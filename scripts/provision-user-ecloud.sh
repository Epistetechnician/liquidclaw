#!/usr/bin/env bash
set -euo pipefail

wallet=""
session=""
config_b64=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --wallet)
      wallet="${2:-}"
      shift 2
      ;;
    --session)
      session="${2:-}"
      shift 2
      ;;
    --config|--config-b64)
      config_b64="${2:-}"
      shift 2
      ;;
    *)
      echo "unknown arg: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$wallet" || -z "$session" || -z "$config_b64" ]]; then
  echo "usage: provision-user-ecloud.sh --wallet <0x...> --session <uuid> --config <base64url-json>" >&2
  exit 2
fi

if ! command -v ecloud >/dev/null 2>&1; then
  echo "ecloud CLI not found in PATH" >&2
  exit 2
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node is required to decode frontdoor config" >&2
  exit 2
fi

if [[ -z "${ECLOUD_FRONTDOOR_IMAGE_REF:-}" ]]; then
  echo "ECLOUD_FRONTDOOR_IMAGE_REF is required" >&2
  exit 2
fi

config_json="$(node -e '
const b64 = process.argv[1] || "";
const pad = "=".repeat((4 - (b64.length % 4)) % 4);
const normalized = (b64 + pad).replace(/-/g, "+").replace(/_/g, "/");
process.stdout.write(Buffer.from(normalized, "base64").toString("utf8"));
' "$config_b64")"

gateway_auth_key="$(printf '%s' "$config_json" | node -e '
let data = "";
process.stdin.on("data", (d) => data += d);
process.stdin.on("end", () => {
  const parsed = JSON.parse(data || "{}");
  process.stdout.write(String(parsed.gateway_auth_key || ""));
});
')"

profile_name="$(printf '%s' "$config_json" | node -e '
let data = "";
process.stdin.on("data", (d) => data += d);
process.stdin.on("end", () => {
  const parsed = JSON.parse(data || "{}");
  process.stdout.write(String(parsed.profile_name || "session"));
});
')"

env_name="${ECLOUD_ENV:-sepolia}"
prefix="${ECLOUD_FRONTDOOR_APP_PREFIX:-liquidclaw-user}"
name="${prefix}-${wallet#0x}"
name="${name:0:42}-${session:0:8}"
description="LiquidClaw session ${session:0:12} (${profile_name})"

deploy_args=(
  compute app deploy
  --environment "$env_name"
  --name "$name"
  --description "$description"
  --image-ref "$ECLOUD_FRONTDOOR_IMAGE_REF"
  --skip-profile
)

if [[ -n "${ECLOUD_FRONTDOOR_ENV_FILE:-}" ]]; then
  deploy_args+=(--env-file "$ECLOUD_FRONTDOOR_ENV_FILE")
fi

deploy_output="$(ecloud "${deploy_args[@]}" 2>&1)" || {
  echo "$deploy_output" >&2
  exit 1
}

app_id="$(printf '%s\n' "$deploy_output" | sed -n 's/^[[:space:]]*App ID:[[:space:]]*//p' | tail -n1)"
if [[ -z "$app_id" ]]; then
  app_id="$(printf '%s\n' "$deploy_output" | sed -n 's/.*\(0x[a-fA-F0-9]\{40\}\).*/\1/p' | tail -n1)"
fi
if [[ -z "$app_id" ]]; then
  echo "failed to determine app id from deploy output" >&2
  echo "$deploy_output" >&2
  exit 1
fi

instance_ip="$(printf '%s\n' "$deploy_output" | sed -n 's/^[[:space:]]*Instance IP:[[:space:]]*//p' | tail -n1)"
if [[ -z "$instance_ip" ]]; then
  info_output="$(ecloud compute app info "$app_id" --environment "$env_name" 2>&1 || true)"
  instance_ip="$(printf '%s\n' "$info_output" | sed -n 's/^[[:space:]]*Instance IP:[[:space:]]*//p' | tail -n1)"
fi
if [[ -z "$instance_ip" ]]; then
  echo "failed to determine instance IP for app $app_id" >&2
  exit 1
fi

instance_port="${ECLOUD_FRONTDOOR_INSTANCE_PORT:-3000}"
instance_url="http://${instance_ip}:${instance_port}/gateway"
if [[ -n "$gateway_auth_key" ]]; then
  instance_url="${instance_url}?token=${gateway_auth_key}"
fi

verify_base="${GATEWAY_FRONTDOOR_VERIFY_APP_BASE_URL:-https://verify-sepolia.eigencloud.xyz/app}"
verify_url="${verify_base%/}/${app_id}"

node -e '
const payload = {
  instance_url: process.argv[1],
  verify_url: process.argv[2],
  app_id: process.argv[3]
};
process.stdout.write(JSON.stringify(payload));
' "$instance_url" "$verify_url" "$app_id"
printf '\n'
