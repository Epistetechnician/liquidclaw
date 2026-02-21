# LiquidClaw Demo Production Release Dossier (Eigen Review)

Status: Conditionally ready (secrets gate blocked)  
Release candidate ID: `liquidclaw-demo-prod-rc-2026-02-21`  
Directive: `MAKE NO MISTAKES.`

## 1. Release Scope

This release candidate packages the Hyperliquid-first, verifiable execution path for a full operator demo:

1. Frontdoor wallet/session provisioning.
2. Agent intent creation and paper-trade execution.
3. Deterministic receipt creation and verification record persistence.
4. Operator controls (`pause`, `resume`, `verify`, `receipts`) with audit visibility.

Primary scope references:

- `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- `docs/LIQUIDCLAW_E2E_TODO_PRD.md`
- `docs/PRODUCTION_DEMO_24H.md`

## 2. Hard Release Gates

Run from repository root:

```bash
./scripts/release-demo-readiness.sh .env.ecloud
```

The gate script enforces:

1. `frontdoor-next` lint
2. `sdk` lint
3. Rust format/check/clippy/tests/rebrand sweep
4. EigenCloud env contract + strict doctor checks
5. HyperClaw lint (if sibling `../hyperClaw` exists)
6. HyperClaw check (if sibling `../hyperClaw` exists)

Local verification snapshot for this candidate:

- `npm run lint` in `frontdoor-next`: pass
- `npm run lint` in `sdk`: pass
- `./scripts/verify-local.sh`: pass
  - Unit/integration/doc tests completed successfully
  - Core test summary: `1295 passed; 0 failed; 1 ignored`

Current blocker from full gate runner execution (`2026-02-21`):

- `.env.ecloud` still contains placeholder values for:
  - `GATEWAY_AUTH_TOKEN`
  - `EIGENCLOUD_AUTH_TOKEN`
- Submission/demo production promotion is blocked until both are replaced with real secrets.

## 3. Demo Narrative Contract (12-15 Minutes)

## 3.1 Phase A: Operator Readiness (2 min)

1. Show release gate output from `./scripts/release-demo-readiness.sh .env.ecloud`.
2. Show strict runtime diagnostics:

```bash
cargo run -- doctor --strict startup
cargo run -- doctor --strict
```

## 3.2 Phase B: Wallet and Policy Integrity (2 min)

1. Open frontdoor and create/restore session.
2. Complete wallet signature verification flow.
3. Confirm session transitions to ready state.
4. Confirm custody mode and policy caps shown in UI/operator status.

## 3.3 Phase C: End-to-End Intent -> Receipt -> Verification (5 min)

1. Launch a paper-mode run from UI or bridge (`/intents` then `/execute`).
2. Capture generated `intent_id` and `receipt_id`.
3. Verify record via API and REPL:

```bash
/verify latest
/receipts latest
```

4. Confirm artifacts exist for independent audit:

- `audits/intents/<intent-id>.json`
- `audits/verifications/<job-id>.json`

## 3.4 Phase D: Operational Control Under Fault (3 min)

1. Trigger pause:

```bash
/pause-agent
```

2. Confirm no new execution receipts during pause window.
3. Switch verification mode to fallback if primary verifier is unavailable.
4. Confirm verification status remains visible and non-silent.
5. Resume:

```bash
/resume-agent
```

## 3.5 Phase E: Evidence Export (1-3 min)

Produce immutable review package:

1. Commit SHA(s)
2. Gate output transcript
3. Intent/receipt/verification IDs
4. Screenshot/video of UI lifecycle transitions
5. Incident log entries for pause/resume or fallback events

## 4. Pass/Fail Criteria for Eigen Submission

Pass only when all are true:

1. Every accepted intent yields a deterministic execution receipt.
2. Every receipt yields a verification record (primary or signed fallback).
3. Attestation/policy controls block unauthorized live-risk paths.
4. Pause/resume controls change runtime behavior immediately and observably.
5. Audit evidence is exportable without log scraping or hidden state.

Any single failure blocks submission and requires a new candidate run.
