# LiquidClaw 24H Production Demo Playbook

Status: Active  
Last updated: 2026-02-20

## 1. Immutable Artifact Flow

1. Build release artifacts once from pinned commits:
   - LiquidClaw: `docs/ws9-deployment-rollback-playbook` branch commit promoted to `main`.
   - HyperClaw: matching `docs/ws9-deployment-rollback-playbook` branch commit promoted to `main`.
2. Record immutable evidence before deploy:
   - Git commit SHAs.
   - `cargo test --all-features` summary for LiquidClaw.
   - `npm run check` summary for HyperClaw.
3. Deploy exact built artifacts to staging, then promote the same artifacts to demo production.
4. Never rebuild between staging pass and production promotion.

## 2. Environment Parity Checklist

Required parity between staging and production:

- LLM backend + endpoint/model tuple (`LLM_BACKEND=anthropic`, `ANTHROPIC_BASE_URL=https://api.minimax.io/anthropic`, approved `ANTHROPIC_MODEL`).
- Hyperliquid network mode and API base URLs.
- Wallet custody mode and vault policy limits.
- Verification backend mode and fallback receipt-chain settings.
- `NEXT_PUBLIC_*` / runtime endpoint URLs used by UI and bridge routes.
- API keys and signing keys present with identical key IDs (values may differ by environment).

Snapshot before deploy:

1. Export current env map to an operator-only encrypted store.
2. Store timestamped snapshot ID and commit SHA.
3. Confirm restore procedure works on staging before production rollout.

## 3. Route-Level Smoke Checks

Run after deploy:

1. LiquidClaw gateway:
   - `GET /api/status/channels`
   - `GET /api/status/verification`
   - `GET /api/routines/visibility`
2. HyperClaw LiquidClaw bridge:
   - `POST /api/liquidclaw/intents`
   - `POST /api/liquidclaw/execute`
   - `POST /api/liquidclaw/verify`
   - `GET /api/liquidclaw/runs/{id}`
3. Wallet/vault smoke:
   - `POST /api/wallet/attest` (`status`, `prepare`, `verify` paths)
   - Existing vault/fund route health checks used by operators.

Acceptance:

- Intent lifecycle resolves from accepted -> execution -> verification.
- Verification fallback path remains operable when primary backend is unavailable.
- Channel status endpoints report healthy/expected degraded states explicitly.

## 4. UI Walkthrough Checklist

1. Open `/agents` and verify agent list renders.
2. Open `/agents/[id]` and verify status pane reflects route health and lifecycle state.
3. Execute a paper-mode run and confirm receipt visibility.
4. Verify receipt status appears in UI without direct log tailing.
5. Confirm pause/resume controls are available and reflected in status surfaces.

## 5. Pause-All Procedure

1. Trigger runtime pause for active agents from operator control path.
2. Confirm no new execution receipts are produced after pause timestamp.
3. Keep status endpoints online for diagnostics while paused.
4. Document incident ticket and operator identity that initiated pause.

## 6. Fallback Verification Mode Procedure

Trigger conditions:

- Primary EigenCloud verification backend unreachable or unhealthy.

Steps:

1. Set verification backend mode to fallback-enabled operation.
2. Confirm signed fallback receipt-chain writes are succeeding.
3. Verify bridge run lookup surfaces fallback verification status.
4. Keep primary backend disabled until health checks are stable.

## 7. Vault Rollback Procedure

1. Pause all active agents.
2. Switch vault configuration to last known good vault address/policy set.
3. Re-run route smoke checks for intent/execute/verify and wallet attestation.
4. Resume execution only after smoke checks pass.

## 8. Environment Snapshot Restore Procedure

1. Select snapshot by timestamp + commit SHA.
2. Restore env variables atomically in deployment platform.
3. Restart services and rerun smoke checks.
4. Record restoration event in incident log with snapshot ID.

## 9. Resume Procedure

1. Confirm pause-all state cleared intentionally by operator.
2. Confirm verification backend mode is expected (primary or fallback).
3. Confirm vault policy and custody settings match approved snapshot.
4. Resume agents in batches and monitor status surfaces for regressions.

## 10. Release-Candidate Gate Runner

Use a single command before each external demo or review run:

```bash
./scripts/release-demo-readiness.sh .env.ecloud
```

This command enforces lint/test/doctor parity across LiquidClaw and HyperClaw (when `../hyperClaw` exists) and blocks demo execution on any failed gate.
As of `2026-02-21`, the remaining env gate failure is placeholder auth tokens in `.env.ecloud` (`GATEWAY_AUTH_TOKEN`, `EIGENCLOUD_AUTH_TOKEN`).

## 11. Canonical Eigen Review Flow

Use this playbook as the operational baseline, then execute the timed script in:

- `docs/EIGEN_REVIEW_DEMO_RELEASE.md`
