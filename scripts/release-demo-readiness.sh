#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_INPUT="${1:-.env.ecloud}"

if [[ "${ENV_INPUT}" = /* ]]; then
  ENV_FILE="${ENV_INPUT}"
else
  ENV_FILE="${REPO_ROOT}/${ENV_INPUT}"
fi

echo "== LiquidClaw demo production readiness =="
echo "repo: ${REPO_ROOT}"
echo "env:  ${ENV_FILE}"

echo "[1/6] frontdoor-next lint"
(
  cd "${REPO_ROOT}/frontdoor-next"
  npm run lint
)

echo "[2/6] sdk lint"
(
  cd "${REPO_ROOT}/sdk"
  npm run lint
)

echo "[3/6] rust verification gates"
"${REPO_ROOT}/scripts/verify-local.sh"

echo "[4/6] eigencloud env + strict doctor"
"${REPO_ROOT}/scripts/verify-ecloud-foundation.sh" "${ENV_FILE}"

if [[ -d "${REPO_ROOT}/../hyperClaw" ]]; then
  echo "[5/6] hyperClaw lint"
  (
    cd "${REPO_ROOT}/../hyperClaw"
    npm run lint
  )

  echo "[6/6] hyperClaw check"
  (
    cd "${REPO_ROOT}/../hyperClaw"
    npm run check
  )
else
  echo "[5/6] hyperClaw lint/check skipped (../hyperClaw not found)"
  echo "[6/6] hyperClaw lint/check skipped (../hyperClaw not found)"
fi

echo "all demo production readiness gates passed"
