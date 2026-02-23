#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENV_INPUT=".env.ecloud"
SKIP_RAILWAY_DEPLOY=0
SKIP_ECLOUD_HTTP_PING=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_INPUT="${2:-}"
      shift 2
      ;;
    --ping-only)
      SKIP_RAILWAY_DEPLOY=1
      shift
      ;;
    --skip-railway-deploy)
      SKIP_RAILWAY_DEPLOY=1
      shift
      ;;
    --skip-ecloud-http-ping)
      SKIP_ECLOUD_HTTP_PING=1
      shift
      ;;
    *)
      echo "unknown arg: $1" >&2
      echo "usage: deploy-railway-ecloud-unison.sh [--env-file <path>] [--ping-only] [--skip-railway-deploy] [--skip-ecloud-http-ping]" >&2
      exit 2
      ;;
  esac
done

if [[ "${ENV_INPUT}" = /* ]]; then
  ENV_FILE="${ENV_INPUT}"
else
  ENV_FILE="${REPO_ROOT}/${ENV_INPUT}"
fi

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

require_cmd() {
  local cmd="$1"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "required command not found: ${cmd}" >&2
    exit 2
  fi
}

json_pick_service_id_by_name() {
  local service_name="$1"
  node -e '
let input = "";
process.stdin.on("data", (d) => input += d);
process.stdin.on("end", () => {
  const doc = JSON.parse(input || "{}");
  const edges = (((doc.services || {}).edges) || []);
  const target = process.argv[1];
  for (const edge of edges) {
    const node = edge && edge.node;
    if (node && node.name === target) {
      process.stdout.write(String(node.id || ""));
      return;
    }
  }
});
' "${service_name}"
}

http_ping() {
  local label="$1"
  local url="$2"
  local attempts="${3:-20}"
  local timeout_secs="${4:-12}"
  local body_file
  body_file="$(mktemp)"
  trap 'rm -f "${body_file}"' RETURN

  for _attempt in $(seq 1 "${attempts}"); do
    local code
    code="$(curl -sS -o "${body_file}" -w '%{http_code}' --max-time "${timeout_secs}" "${url}" || true)"
    if [[ "${code}" =~ ^[23][0-9][0-9]$ ]]; then
      echo "[PASS] ${label}: ${url} (${code})"
      return 0
    fi
    sleep 2
  done

  echo "[FAIL] ${label}: ${url}" >&2
  if [[ -s "${body_file}" ]]; then
    echo "[FAIL] response snippet: $(head -c 240 "${body_file}")" >&2
  fi
  return 1
}

ecloud_status_ping() {
  local app_id="$1"
  local env_name="$2"
  local output
  output="$(ecloud compute app info "${app_id}" --environment "${env_name}" 2>&1)" || {
    echo "[FAIL] ecloud app info failed for ${app_id}" >&2
    echo "${output}" >&2
    return 1
  }

  local status
  status="$(printf '%s\n' "${output}" | sed -n 's/^[[:space:]]*Status:[[:space:]]*//p' | head -n1)"
  if [[ "${status}" == "Running" ]]; then
    echo "[PASS] ecloud app status: ${app_id} (${env_name}) => ${status}"
    return 0
  fi

  echo "[FAIL] ecloud app status: ${app_id} (${env_name}) => ${status:-unknown}" >&2
  return 1
}

resolve_ecloud_gateway_base_url() {
  if [[ -n "${UNISON_GATEWAY_BASE_URL:-}" ]]; then
    printf '%s' "${UNISON_GATEWAY_BASE_URL}"
    return
  fi
  if [[ -n "${ECLOUD_GATEWAY_BASE_URL:-}" ]]; then
    printf '%s' "${ECLOUD_GATEWAY_BASE_URL}"
    return
  fi
  if [[ -n "${LIQUIDCLAW_GATEWAY_BASE_URL:-}" ]]; then
    printf '%s' "${LIQUIDCLAW_GATEWAY_BASE_URL}"
    return
  fi

  if [[ -z "${ECLOUD_APP_ID:-}" ]]; then
    return
  fi

  local env_name="${ECLOUD_ENV:-sepolia}"
  local instance_port="${ECLOUD_GATEWAY_PORT:-3000}"
  local info_output
  info_output="$(ecloud compute app info "${ECLOUD_APP_ID}" --environment "${env_name}" 2>/dev/null || true)"
  local instance_ip
  instance_ip="$(printf '%s\n' "${info_output}" | sed -n 's/^[[:space:]]*IP:[[:space:]]*//p' | head -n1)"
  if [[ -n "${instance_ip}" ]]; then
    printf 'http://%s:%s' "${instance_ip}" "${instance_port}"
  fi
}

gateway_base_url="$(resolve_ecloud_gateway_base_url)"
ecloud_env_name="${ECLOUD_ENV:-sepolia}"
ecloud_app_id="${ECLOUD_APP_ID:-${LIQUIDCLAW_ECLOUD_APP_ID:-}}"

railway_public_domain="${RAILWAY_PUBLIC_DOMAIN:-}"
railway_public_url=""
explicit_gateway_url=0
if [[ -n "${UNISON_GATEWAY_BASE_URL:-}" || -n "${ECLOUD_GATEWAY_BASE_URL:-}" || -n "${LIQUIDCLAW_GATEWAY_BASE_URL:-}" ]]; then
  explicit_gateway_url=1
fi

if [[ "${SKIP_ECLOUD_HTTP_PING}" -ne 1 && "${explicit_gateway_url}" -ne 1 && -n "${ecloud_app_id}" ]]; then
  if [[ "${gateway_base_url}" =~ ^http://[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+:[0-9]+$ ]]; then
    # Auto-derived eCloud instance IPs are often private/restricted from operator machines.
    SKIP_ECLOUD_HTTP_PING=1
    echo "[INFO] skipping direct eCloud HTTP health ping for auto-derived instance IP (${gateway_base_url})"
  fi
fi

if [[ "${SKIP_RAILWAY_DEPLOY}" -ne 1 ]]; then
  require_cmd railway
  require_cmd node

  if [[ -z "${RAILWAY_PROJECT_ID:-}" ]]; then
    echo "RAILWAY_PROJECT_ID is required for Railway deploy" >&2
    exit 2
  fi

  if [[ -z "${gateway_base_url}" ]]; then
    echo "gateway base URL is required; set one of UNISON_GATEWAY_BASE_URL, ECLOUD_GATEWAY_BASE_URL, LIQUIDCLAW_GATEWAY_BASE_URL, or ECLOUD_APP_ID" >&2
    exit 2
  fi

  frontdoor_privy_app_id="${RAILWAY_NEXT_PUBLIC_PRIVY_APP_ID:-${NEXT_PUBLIC_PRIVY_APP_ID:-${GATEWAY_FRONTDOOR_PRIVY_APP_ID:-}}}"
  if [[ -z "${frontdoor_privy_app_id}" ]]; then
    echo "NEXT_PUBLIC_PRIVY_APP_ID is required for frontdoor-next deploy; set RAILWAY_NEXT_PUBLIC_PRIVY_APP_ID or GATEWAY_FRONTDOOR_PRIVY_APP_ID in env" >&2
    exit 2
  fi
  frontdoor_privy_client_id="${RAILWAY_NEXT_PUBLIC_PRIVY_CLIENT_ID:-${NEXT_PUBLIC_PRIVY_CLIENT_ID:-${GATEWAY_FRONTDOOR_PRIVY_CLIENT_ID:-}}}"
  frontdoor_default_network="${RAILWAY_FRONTDOOR_DEFAULT_NETWORK:-${NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK:-${HYPERLIQUID_NETWORK:-testnet}}}"

  service_name="${RAILWAY_SERVICE_NAME:-liquidclaw-frontdoor-next}"
  environment_name="${RAILWAY_ENVIRONMENT_NAME:-production}"
  workspace_name="${RAILWAY_WORKSPACE:-}"

  release_version="${UNISON_RELEASE_VERSION:-$(git -C "${REPO_ROOT}" rev-parse --short=12 HEAD)}"

  echo "== Railway + eCloud unison deploy =="
  echo "repo:            ${REPO_ROOT}"
  echo "frontdoor root:  ${REPO_ROOT}/frontdoor-next"
  echo "railway project: ${RAILWAY_PROJECT_ID}"
  echo "railway service: ${service_name}"
  echo "environment:     ${environment_name}"
  echo "gateway base:    ${gateway_base_url}"

  railway whoami >/dev/null

  cd "${REPO_ROOT}/frontdoor-next"

  link_args=(--project "${RAILWAY_PROJECT_ID}" --environment "${environment_name}")
  if [[ -n "${workspace_name}" ]]; then
    link_args+=(--workspace "${workspace_name}")
  fi
  railway link "${link_args[@]}" >/dev/null

  status_json="$(railway status --json)"
  service_id="$(printf '%s' "${status_json}" | json_pick_service_id_by_name "${service_name}")"

  if [[ -z "${service_id}" ]]; then
    # Railway add still prompts for optional variable entry; provide an empty line.
    printf '\n' | railway add --service "${service_name}" >/dev/null
  fi

  railway service link "${service_name}" >/dev/null

  var_args=(
    --service "${service_name}"
    --environment "${environment_name}"
    --skip-deploys
    --set "LIQUIDCLAW_GATEWAY_BASE_URL=${gateway_base_url}"
    --set "NEXT_PUBLIC_PRIVY_APP_ID=${frontdoor_privy_app_id}"
    --set "NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK=${frontdoor_default_network}"
    --set "LIQUIDCLAW_DEPLOY_VERSION=${release_version}"
  )
  if [[ -n "${frontdoor_privy_client_id}" ]]; then
    var_args+=(--set "NEXT_PUBLIC_PRIVY_CLIENT_ID=${frontdoor_privy_client_id}")
  fi
  railway variables "${var_args[@]}" >/dev/null

  railway up --service "${service_name}" --environment "${environment_name}" --detach >/dev/null

  railway_public_domain="$(railway variables --service "${service_name}" --environment "${environment_name}" --kv | sed -n 's/^RAILWAY_PUBLIC_DOMAIN=//p' | head -n1)"
  if [[ -z "${railway_public_domain}" ]]; then
    railway domain --service "${service_name}" >/dev/null 2>&1 || true
    railway_public_domain="$(railway variables --service "${service_name}" --environment "${environment_name}" --kv | sed -n 's/^RAILWAY_PUBLIC_DOMAIN=//p' | head -n1)"
  fi
fi

if [[ -n "${railway_public_domain}" ]]; then
  if [[ "${railway_public_domain}" =~ ^https?:// ]]; then
    railway_public_url="${railway_public_domain}"
  else
    railway_public_url="https://${railway_public_domain}"
  fi
fi

failures=0

if [[ -n "${railway_public_url}" ]]; then
  http_ping "railway frontdoor root" "${railway_public_url}" 20 12 || failures=$((failures + 1))
  http_ping "railway frontdoor bootstrap proxy" "${railway_public_url}/api/frontdoor/bootstrap" 20 12 || failures=$((failures + 1))
fi

if [[ "${SKIP_ECLOUD_HTTP_PING}" -ne 1 && -n "${gateway_base_url}" ]]; then
  http_ping "ecloud gateway health" "${gateway_base_url}/api/health" 20 8 || failures=$((failures + 1))
fi

if [[ -n "${ecloud_app_id}" ]]; then
  require_cmd ecloud
  ecloud_status_ping "${ecloud_app_id}" "${ecloud_env_name}" || failures=$((failures + 1))
fi

if (( failures > 0 )); then
  echo "unison deploy/ping finished with ${failures} failure(s)" >&2
  exit 1
fi

echo "unison deploy/ping checks passed"
if [[ -n "${railway_public_url}" ]]; then
  echo "railway_url=${railway_public_url}"
fi
