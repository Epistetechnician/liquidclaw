#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENV_INPUT=".env.ecloud"
declare -a URLS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_INPUT="${2:-}"
      shift 2
      ;;
    --url)
      URLS+=("${2:-}")
      shift 2
      ;;
    *)
      echo "unknown arg: $1" >&2
      echo "usage: ping-production-deployment.sh [--env-file <path>] [--url <https://...>]..." >&2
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

http_ping() {
  local url="$1"
  local body_file
  body_file="$(mktemp)"
  trap 'rm -f "${body_file}"' RETURN

  local code
  code="$(curl -sS -o "${body_file}" -w '%{http_code}' --max-time 12 "${url}" || true)"
  if [[ "${code}" =~ ^[23][0-9][0-9]$ ]]; then
    echo "[PASS] ${url} (${code})"
    return 0
  fi

  echo "[FAIL] ${url} (${code:-n/a})" >&2
  if [[ -s "${body_file}" ]]; then
    echo "[FAIL] response snippet: $(head -c 240 "${body_file}")" >&2
  fi
  return 1
}

if (( ${#URLS[@]} == 0 )); then
  if [[ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]]; then
    URLS+=("https://${RAILWAY_PUBLIC_DOMAIN}")
    URLS+=("https://${RAILWAY_PUBLIC_DOMAIN}/api/frontdoor/bootstrap")
  fi
  if [[ -n "${ECLOUD_GATEWAY_BASE_URL:-}" ]]; then
    URLS+=("${ECLOUD_GATEWAY_BASE_URL}/api/health")
  fi
fi

if (( ${#URLS[@]} == 0 )); then
  echo "no URLs to ping; pass one or more --url values or set RAILWAY_PUBLIC_DOMAIN/ECLOUD_GATEWAY_BASE_URL in env" >&2
  exit 2
fi

failures=0
for url in "${URLS[@]}"; do
  http_ping "${url}" || failures=$((failures + 1))
done

if [[ -n "${ECLOUD_APP_ID:-}" ]]; then
  if ! command -v ecloud >/dev/null 2>&1; then
    echo "[FAIL] ecloud CLI not found for ECLOUD_APP_ID status check" >&2
    failures=$((failures + 1))
  else
    status="$(ecloud compute app info "${ECLOUD_APP_ID}" --environment "${ECLOUD_ENV:-sepolia}" 2>/dev/null | sed -n 's/^[[:space:]]*Status:[[:space:]]*//p' | head -n1)"
    if [[ "${status}" == "Running" ]]; then
      echo "[PASS] ECLOUD_APP_ID ${ECLOUD_APP_ID} status: ${status}"
    else
      echo "[FAIL] ECLOUD_APP_ID ${ECLOUD_APP_ID} status: ${status:-unknown}" >&2
      failures=$((failures + 1))
    fi
  fi
fi

if (( failures > 0 )); then
  echo "production ping checks failed: ${failures}" >&2
  exit 1
fi

echo "production ping checks passed"
