# LiquidClaw Verifiable Hyperliquid Agent Kit PRD

Status: Active (living document)  
Last updated: 2026-02-20

Execution checklist:
- `docs/LIQUIDCLAW_E2E_TODO_PRD.md`

## 1. Product Directive

LiquidClaw is the verifiable Hyperliquid agent kit built by forking the IronClaw core (OpenClaw-inspired Rust runtime) and extending it with Hyperliquid-native execution, verification, and sovereignty controls.

## 2. Core Goals

1. Preserve IronClaw runtime strengths: privacy, security, sandboxing, and resilient agent orchestration.
2. Deliver Hyperliquid-first agent operation with policy-gated execution.
3. Produce deterministic, auditable intent and execution receipts for each run.
4. Support end-to-end verifiability with EigenCloud primary backend and signed fallback artifacts.
5. Ship a production demo path usable by external users.

## 3. 24-Hour Production Demo Objective

- Public Railway demo.
- Web + API user path.
- Hyperliquid paper-trade execution using live market data.
- Operator + user wallet model with attestation checks.
- Real-time run and verification visibility in UI.

## 4. Scope

In scope:
- LiquidClaw intent ingress and receipt/status egress.
- HyperClaw integration for Hyperliquid market/execution paths.
- Verification adapter and receipt persistence.
- Monitoring, smoke tests, rollback steps, and operator runbook updates.

Out of scope:
- Multi-channel expansion (Slack/WhatsApp/Discord/Signal).
- Uncapped live trading.
- Non-Hyperliquid exchange integrations.
- Deep runtime refactors outside demo-critical path.

## 5. Architecture Commitments

1. HyperClaw submits strategy/risk envelopes to LiquidClaw intent endpoints.
2. LiquidClaw normalizes intents and emits deterministic `IntentEnvelope`.
3. HyperClaw execution adapter simulates paper orders against Hyperliquid market context.
4. Execution emits immutable `ExecutionReceipt`.
5. Verification service writes `VerificationRecord` with EigenCloud primary path.
6. LiquidClaw persists receipt and verification references and streams lifecycle updates.

## 6. Public Interfaces (MS-4 Updated)

HyperClaw routes:
- `app/api/liquidclaw/intents/route.ts` (`POST`)
- `app/api/liquidclaw/execute/route.ts` (`POST`)
- `app/api/liquidclaw/verify/route.ts` (`POST`)
- `app/api/liquidclaw/runs/[id]/route.ts` (`GET`)

LiquidClaw modules:
- `src/tools/hyperliquid.rs` (Hyperliquid tool interface)
- `src/agent/intent.rs` (typed intent, execution, and verification artifacts)
- `src/settings.rs` (intent runtime configuration surface)

Shared runtime types:
- `IntentEnvelope { intent_id, agent_id, user_id, strategy, risk_limits, market_context_hash, created_at }`
- `ExecutionReceipt { receipt_id, intent_id, mode, symbol, side, notional, price_ref, simulated_fills, decision_hash, created_at }`
- `VerificationRecord { verification_id, receipt_id, backend, proof_ref, status, verified_at }`

Bridge payload extensions (MS-4):
- `ExecutionReceiptBridge { ...ExecutionReceipt, intent_hash, receipt_hash }`
- `VerificationRecordBridge { ...VerificationRecord, verification_hash }`
- `RunLifecycle { run_id, lookup.kind, lifecycle, stage.intent|execution|verification }`

Current REPL command/status surface (delivered in WS-2):
- Crypto workflow commands: `/positions`, `/exposure`, `/funding`, `/vault ...`, `/risk`, `/pause-agent`, `/resume-agent`, `/verify <receipt-id|latest>`, `/receipts <agent-id|all|latest>`.
- Alias/canonicalization support for command variants (for example `/pos`, `/fund`, `/pauseagent`, `/verify-receipt`, `/receipt-log`).
- Unknown slash commands return typo-tolerant suggestions and `/help` guidance.
- Runtime status events are emitted and rendered as structured staged payloads (`intent`, `execution`, `verification`) with typed incidents for `auth`, `channel`, `mcp`, and `verification`.
- WS-2 command handlers now include local attested `/vault run` execution plus audit-backed `/verify` and `/receipts` retrieval; bridge lifecycle/state continuity remains in WS-3 through WS-5 scope.
- Bridge routes enforce stage ordering and deterministic hash continuity so operators can resolve runs consistently by intent, receipt, or verification identifiers.

## 7. Security and Sovereignty Requirements

- Paper mode default.
- No live execution without signer/policy gate enforcement.
- Persist receipt lineage for all in-scope actions.
- Keep verification fallback path active when primary backend fails.
- Do not weaken sandbox, secrets handling, or tool safety controls inherited from IronClaw.

## 8. Validation Gates

LiquidClaw:
- `./scripts/verify-local.sh`

HyperClaw:
- `npm run clean:cache`
- `npm install`
- `npm run lint`
- `npm run check`
- `npm run preflight:mainnet`

Gate execution status (2026-02-20):
- LiquidClaw verification path runs through compile, clippy, and tests successfully; rebrand sweep currently fails on intentional `IronClaw` references in documentation.
- HyperClaw quality gates (`clean:cache`, `install`, `lint`, `check`) pass; `preflight:mainnet` blocks until required mainnet env values are provisioned.

## 9. Acceptance Criteria

1. Agent lifecycle: create, start, tick, and stop without orphaned runners.
2. Intent execution: deterministic paper receipt generated per accepted intent.
3. Wallet controls: unattested user wallet cannot activate execution path.
4. Verification: each receipt maps to visible verification record in API/UI.
5. Reliability: pause/rollback procedures function under degraded verification conditions.

## 10. Ongoing Workboard

- [x] MS-0 Track D: Provider-agnostic inference selection and startup auth gating (no NEAR AI requirement when non-NEAR backend is selected).
- [x] MS-0 Track D: Provider-specific auth/session reconciliation across DB, disk, and encrypted secret paths.
- [ ] MS-0 Track D: Embeddings endpoint preflight probe + non-200 downgrade path.
- [x] WS-2: REPL crypto command surface and alias canonicalization.
- [x] WS-2: Unknown slash command typo-suggestion flow.
- [x] WS-2: Structured runtime stage/incident status rendering in REPL.
- [x] MS-4: Intent/execution/verification bridge hardening (deterministic hash propagation, stage gating, lifecycle lookup semantics).
- [ ] Hyperliquid-first onboarding prompts.
- [x] Signer/policy configuration gates for live execution.
- [x] Verifiable action ledger and intent receipts as first-class runtime artifacts.
- [x] Hyperliquid-specific status/doctor checks.
- [x] Integration tests for onboarding extensions, intent lifecycle, receipt generation, verification fallback, and status reporting.
- [x] WS-9 deployment/rollback docs:
  - `docs/PRODUCTION_DEMO_24H.md`
  - `../hyperClaw/docs/PRODUCTION_RUNBOOK.md`

## 11. Operating Rule

Work in this directory follows this directive: `MAKE NO MISTAKES.`
