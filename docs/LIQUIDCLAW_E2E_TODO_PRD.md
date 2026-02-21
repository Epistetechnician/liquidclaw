# LiquidClaw End-to-End TODO PRD

Status: Active (execution checklist)  
Last updated: 2026-02-20  
Directive: `MAKE NO MISTAKES.`

## 1. Objective

Build LiquidClaw as a production-grade, verifiable Hyperliquid agent kit by extending the IronClaw-derived Rust runtime with:

1. Hyperliquid-first onboarding and runtime defaults.
2. Professional REPL and gateway experience for crypto-native operations.
3. Policy-gated trading and vault workflows.
4. End-to-end verifiability (EigenCloud primary, signed fallback receipts).
5. Operational safety, observability, rollback, and deterministic validation gates.

## 1.1 Architecture Overview

Canonical source:

- `docs/LIQUIDCLAW_ARCHITECTURE.md`

```mermaid
flowchart TB
  subgraph ingress["Ingress Surface"]
    repl["REPL Console"]
    gateway["Web Gateway (HTTP/SSE/WS)"]
    webhook["HTTP Webhook"]
    wasm_channels["WASM Channels (Telegram/Slack/Custom)"]
  end

  subgraph control["LiquidClaw Control Plane"]
    router["Agent Loop + Router"]
    scheduler["Scheduler + Routine Engine"]
    policy["Policy Engine (paper/live, caps, kill switch)"]
  end

  subgraph execution["Execution + Verification Plane"]
    hl_tool["Hyperliquid Tooling"]
    bridge["HyperClaw Bridge Routes<br/>/intents /execute /verify /runs/:id"]
    verifier["EigenCloud Verifier<br/>+ Signed Fallback Chain"]
  end

  subgraph data["State + Knowledge Plane"]
    memory["Workspace Memory + Hybrid Search"]
    db["Database (Postgres/libSQL)"]
    secrets["Secrets Store (encrypted at rest)"]
    artifacts["Artifacts<br/>IntentEnvelope / ExecutionReceipt / VerificationRecord"]
  end

  subgraph isolation["Isolation + Extensibility Plane"]
    registry["Tool Registry"]
    builtin["Built-in Tools"]
    mcp["MCP Servers"]
    wasm_tools["WASM Tools"]
    worker["Sandboxed Worker (Docker + policy controls)"]
  end

  repl --> router
  gateway --> router
  webhook --> router
  wasm_channels --> router

  router --> scheduler
  scheduler --> router
  router --> policy
  router --> registry

  registry --> builtin
  registry --> mcp
  registry --> wasm_tools
  registry --> hl_tool
  policy --> hl_tool
  hl_tool --> bridge
  bridge --> verifier

  router <--> memory
  memory <--> db
  router --> db
  router --> secrets

  hl_tool --> artifacts
  verifier --> artifacts
  db --> artifacts

  router -. isolated workloads .-> worker
  worker -. execution results .-> router

  classDef ingress fill:#ecfeff,stroke:#0e7490,color:#083344,stroke-width:1.5px;
  classDef control fill:#eef2ff,stroke:#3730a3,color:#1e1b4b,stroke-width:1.5px;
  classDef execution fill:#fff7ed,stroke:#c2410c,color:#7c2d12,stroke-width:1.5px;
  classDef data fill:#f0fdf4,stroke:#166534,color:#14532d,stroke-width:1.5px;
  classDef isolation fill:#fefce8,stroke:#a16207,color:#713f12,stroke-width:1.5px;

  class repl,gateway,webhook,wasm_channels ingress;
  class router,scheduler,policy control;
  class hl_tool,bridge,verifier execution;
  class memory,db,secrets,artifacts data;
  class registry,builtin,mcp,wasm_tools,worker isolation;
```

## 2. Scope and Codebase Boundaries

Core runtime and onboarding live in:

- `src/setup/wizard.rs`
- `src/setup/README.md`
- `src/settings.rs`
- `src/main.rs`
- `src/agent/*`
- `src/channels/repl.rs`
- `src/channels/http.rs`
- `src/channels/web/*`
- `src/tools/*`

Execution, vault, and attestation capabilities to integrate from HyperClaw:

- `../hyperClaw/lib/hyperliquid.ts`
- `../hyperClaw/lib/agent-runner.ts`
- `../hyperClaw/lib/agent-lifecycle.ts`
- `../hyperClaw/lib/watchers.ts`
- `../hyperClaw/lib/account-manager.ts`
- `../hyperClaw/lib/agent-attestation.ts`
- `../hyperClaw/lib/wallet-attestation.ts`
- `../hyperClaw/app/api/fund/route.ts`
- `../hyperClaw/app/api/agents/route.ts`
- `../hyperClaw/app/api/trade/route.ts`

## 3. Current Baseline and Immediate Defects to Eliminate

Reference runtime incidents observed in the current flow:

1. `cargo run` launched from workspace root fails (no `Cargo.toml` at root).
2. MCP server connect failures (`localhost:3014` refused).
3. Provider embeddings requests (including NEAR AI) returning `404`.
4. Telegram WASM channel instantiation/import mismatch.
5. Session appears valid at boot but later LLM calls fail with auth error.

These are release blockers for a professional end-to-end experience.

## 4. End-State System Flow

1. Operator runs `liquidclaw onboard`.
2. Wizard configures database, security, LLM, channels, Hyperliquid profile, vault mode, and verification backend.
3. `liquidclaw` starts REPL + gateway with clean health checks and no silent degradation.
4. User creates/activates trading agent via web/API/REPL.
5. Agent emits structured trading intent.
6. Hyperliquid paper execution path returns deterministic execution receipt.
7. Receipt is verified (EigenCloud primary) and persisted with signed fallback chain.
8. Vault state, trade state, and verification state stream to UI and REPL.
9. Operator can pause, rollback, and audit every action from a single control plane.

## 5. Workstream Plan (Detailed TODO)

## WS-0: Runtime Stabilization (P0)

### WS-0.1 Startup and Environment Clarity

- [x] Add explicit startup guardrails that detect wrong working directory for `cargo run` and print canonical run commands.
  - Files: `README.md`, `src/main.rs`
- [x] Add a `liquidclaw doctor startup` check to validate required local services and ports before runtime init.
  - Files: `src/cli/doctor.rs`, `src/cli/mod.rs`

Acceptance:

- Running from wrong directory yields deterministic guidance, not ambiguous failure.
- `liquidclaw doctor` reports actionable startup failures before agent boot.

### WS-0.2 MCP Connectivity Reliability

- [x] Add MCP preflight check during startup: ping configured servers, classify failures by DNS/connect/auth.
  - Files: `src/tools/mcp/health.rs`, `src/cli/doctor.rs`, `src/main.rs`
- [x] Expose MCP health in status surfaces (`/status`, gateway status panel, REPL summary).
  - Files: `src/cli/status.rs`, `src/channels/web/server.rs`, `src/tools/mcp/health.rs`

Acceptance:

- MCP failures are visible as typed health states, not only warnings in logs.

### WS-0.3 Provider-Agnostic LLM Session and Embeddings Hardening (No NEAR AI Dependency, MS-0 Track D)

MS-0 requirement: runtime and onboarding must not depend on NEAR AI. Users must be able to choose from:

1. `NEAR AI` - multi-model access via NEAR account
2. `Anthropic` - Claude models (direct API key)
3. `OpenAI` - GPT models (direct API key)
4. `Ollama` - local models, no API key needed
5. `OpenAI-compatible` - custom endpoint (vLLM, LiteLLM, Together, etc.)

- [x] Enforce provider selection as a first-class startup invariant; no implicit fallback that requires NEAR AI.
  - Delivered in runtime:
    - Onboarding provider menu supports `NEAR AI`, `Anthropic`, `OpenAI`, `Ollama`, and `OpenAI-compatible`.
    - Session auth at boot is gated to `LLM_BACKEND=nearai` without `NEARAI_API_KEY`.
  - Files: `src/setup/wizard.rs`, `src/settings.rs`, `src/main.rs`
- [x] Harden provider-specific auth/session reconciliation:
  - NEAR AI session token path (`nearai.session_token`, legacy key fallback, disk session file).
  - Direct API key paths (Anthropic, OpenAI, OpenAI-compatible).
  - No-auth local path (Ollama).
  - Delivered in runtime:
    - Session persistence loads from `nearai.session_token`, falls back to legacy `nearai.session`, and mirrors to disk session file.
    - Legacy `NEARAI_SESSION_TOKEN` is migrated into managed session storage at startup.
    - Direct provider API keys persist as encrypted secrets (`llm_anthropic_api_key`, `llm_openai_api_key`, `llm_compatible_api_key`) and are injected before LLM config re-resolve.
  - Files: `src/llm/session.rs`, `src/bootstrap.rs`, `src/settings.rs`, `src/setup/wizard.rs`
- [x] Add explicit embeddings endpoint health probe and fallback behavior for the selected provider when embeddings path returns non-200.
  - Files: `src/workspace/embeddings.rs`, `src/main.rs`, `src/setup/wizard.rs`

Acceptance:

- Boot succeeds without NEAR AI when another supported provider is selected.
- Session-valid boot cannot degrade into immediate auth failure on first chat turn for any configured provider.
- Embeddings failure downgrades cleanly with clear operator signal for the selected provider.

Track D status (2026-02-20): 3 of 3 scoped items delivered, including embeddings preflight/downgrade probe.

### WS-0.4 WASM Telegram Compatibility

- [x] Add version handshake between host WIT bindings and channel component metadata at load time.
  - Files: `src/channels/wasm/loader.rs`, `src/channels/wasm/wrapper.rs`, `src/channels/wasm/schema.rs`
- [x] Validate bundled and filesystem channel compatibility before start; block incompatible channel with clear remediation.
  - Files: `src/channels/wasm/bundled.rs`, `src/setup/channels.rs`, `docs/BUILDING_CHANNELS.md`

Acceptance:

- Incompatible channel imports are detected pre-start and include rebuild steps.

## WS-1: Hyperliquid-Native Setup Wizard

### WS-1.1 Extend Wizard from 7 Steps to 10 Steps

Current spec is 7 steps in `src/setup/README.md`. Extend to:

1. Database  
2. Security  
3. Inference Provider  
4. Model Selection  
5. Embeddings  
6. Channel Configuration  
7. Background Tasks  
8. Hyperliquid Runtime Profile  
9. Wallet and Vault Policy  
10. Verification Backend

### WS-1.2 Step 8 - Hyperliquid Runtime Profile

- [x] Add prompts for network, API base URLs, timeout/retry defaults, and paper/live mode policy.
  - Files: `src/setup/wizard.rs`, `src/settings.rs`, `src/config/mod.rs`

### WS-1.3 Step 9 - Wallet and Vault Policy

- [x] Add custody mode selection (operator wallet, user wallet, dual mode).
- [x] Add vault addresses and policy controls (max position size, leverage caps, kill switch behavior).
  - Files: `src/setup/wizard.rs`, `src/settings.rs`, `src/setup/README.md`

### WS-1.4 Step 10 - Verification Backend

- [x] Add EigenCloud endpoint/auth prompts.
- [x] Add signed fallback receipt-chain settings for offline verification continuity.
  - Files: `src/setup/wizard.rs`, `src/settings.rs`, `src/setup/README.md`

Acceptance:

- Wizard produces a complete Hyperliquid + verification configuration with no post-onboard manual patching for demo operation.

## WS-2: Professional LiquidClaw REPL for Crypto Operations

### WS-2.1 Command and UX Upgrades

- [x] Add crypto-native command aliases and workflows:
  - `/positions`
  - `/exposure`
  - `/funding`
  - `/vault`
  - `/risk`
  - `/pause-agent`
  - `/resume-agent`
  - `/verify <receipt-id>`
  - `/receipts <agent-id>`
  - Delivered in runtime:
    - System command parser canonicalizes aliases for positions/exposure/funding/risk plus pause/resume and receipt/verify variants.
    - REPL slash completion/help now exposes the WS-2 command set, including `/verify <receipt-id>` and `/receipts <agent-id>`.
    - Command handlers return deterministic, formatted status surfaces for `/positions`, `/vault`, and `/risk` using configured runtime policy and stored audit telemetry.
    - `/funding` and `/vault` now execute HyperClaw bridge-backed fund/vault workflows (provision/fund/balance + create/deposit/withdraw), with testnet-first mutation gating and explicit mainnet override.
    - `/vault run` and `/vault execute` now support local attested strategy execution path using deterministic Hyperliquid receipts + proof lineage + persisted audit artifacts.
    - `/verify` and `/receipts` now read persisted audit records instead of returning placeholder acknowledgements.
  - Files: `src/agent/commands.rs`, `src/agent/submission.rs`, `src/channels/repl.rs`

- [x] Add typo-tolerant command suggestions for unknown slash commands.
  - Delivered in runtime:
    - Unknown slash commands now return edit-distance-based suggestions (top 1-3 candidates) and always include `Try /help`.
  - Files: `src/agent/commands.rs`

### WS-2.2 REPL Status and Incident Surface

- [x] Replace generic processing/status lines with domain-meaningful statuses for intent, execution, and verification stages.
  - Delivered in runtime:
    - Agent emits structured runtime stage events (`intent`, `execution`, `verification`) with stage states (`started`, `completed`, `failed`, `blocked`, `awaiting_input`).
    - Intent labels are surfaced as stable identifiers (for example `command.positions`, `job.status`, `chat.message`).
  - Files: `src/channels/repl.rs`, `src/agent/thread_ops.rs`, `src/agent/router.rs`

- [x] Add structured error explanations for auth, channel, MCP, and verification failures.
  - Delivered in runtime:
    - `StatusUpdate::Status` now carries a JSON envelope (`kind=ws2_runtime_status`, `version=1`) with optional structured incident payload.
    - REPL decodes and renders failure domain, code, retryability, and message for auth/channel/MCP/verification incidents.
  - Files: `src/channels/repl.rs`, `src/error.rs`, `src/llm/session.rs`

Acceptance:

- REPL operates as a professional fund-manager console with actionable, crypto-specific control and diagnostics.

WS-2 status (2026-02-20): command parsing/surface, typo suggestions, runtime stage signaling, structured incident rendering, attested `/vault run` flow, and audit-backed `/verify` + `/receipts` retrieval are delivered. Bridge lifecycle continuity and external backend parity remain tracked in WS-3 through WS-5.

## WS-3: Hyperliquid Intent and Execution Pipeline

### WS-3.1 Intent Contracts in LiquidClaw

- [x] Introduce typed runtime artifacts:
  - `IntentEnvelope`
  - `ExecutionReceipt`
  - `VerificationRecord`
  - Files: `src/agent/intent.rs` (new), `src/agent/mod.rs`, `src/settings.rs`

### WS-3.2 Hyperliquid Tool Surface

- [x] Implement `src/tools/hyperliquid.rs` with paper execution primitives and deterministic serialization.
- [x] Register tool in runtime registry and command surfaces.
  - Files: `src/tools/mod.rs`, `src/tools/registry.rs`, `src/tools/hyperliquid.rs` (new)

### WS-3.3 HyperClaw Bridge Endpoints

- [x] Add dedicated bridge routes:
  - `../hyperClaw/app/api/liquidclaw/intents/route.ts`
  - `../hyperClaw/app/api/liquidclaw/execute/route.ts`
  - `../hyperClaw/app/api/liquidclaw/verify/route.ts`
  - `../hyperClaw/app/api/liquidclaw/runs/[id]/route.ts`

Acceptance:

- Intent accepted -> execution simulated -> receipt persisted in a deterministic and queryable chain.

MS-4 status (2026-02-19): WS-3 delivery was hardened with explicit artifact validation controls, deterministic execution/verification hash propagation at bridge boundaries, and stage-ordered route behavior (intent -> execution -> verification) with lifecycle-oriented run lookups.

## WS-4: Verifiable Trading Vault Pipeline

### WS-4.1 Vault and Funding Integration

- [x] Reuse funding and vault pathways from HyperClaw:
  - `../hyperClaw/app/api/fund/route.ts`
  - `../hyperClaw/lib/agentic-vault.ts`
  - `../hyperClaw/lib/vault.ts`
- [x] Add LiquidClaw-side vault operation adapters with strict policy checks.
  - Files: `src/channels/http.rs`, `src/agent/router.rs`, `src/tools/hyperliquid.rs`

### WS-4.2 Wallet Sovereignty and Attestation

- [x] Integrate wallet attestation challenge/verify flow into activation gates.
  - Files: `../hyperClaw/app/api/wallet/attest/route.ts`, `../hyperClaw/lib/wallet-attestation.ts`
- [x] Ensure unattested user wallets cannot enter execution path.
  - Files: `src/agent/router.rs`, `src/agent/commands.rs`, `src/channels/http.rs`

Acceptance:

- Vault actions are policy-gated and auditable; wallet identity assertions are enforced before activation.

## WS-5: End-to-End Verifiability (EigenCloud + Fallback)

### WS-5.1 Verification Adapter

- [x] Implement LiquidClaw verifier adapter with pluggable backends:
  - EigenCloud primary.
  - Signed local receipt-chain fallback.
  - Files: `src/agent/attestation.rs` (new), `src/secrets/store.rs`, `src/secrets/types.rs`

### WS-5.2 Receipt Chain

- [x] Create deterministic hash-chain linking:
  - intent hash
  - execution receipt hash
  - verification record hash
- [x] Store chain references in DB settings/workspace records for audit replay.
  - Files: `src/db/*`, `src/workspace/*`, `src/agent/intent.rs`

Acceptance:

- Every executed intent has a cryptographically linked proof lineage even when primary verification backend is unavailable.

## WS-6: Gateway, Status, Doctor, and Operator Controls

### WS-6.1 Status Surfaces

- [x] Add channel and verification status endpoints in web gateway.
  - Files: `src/channels/web/server.rs`, `src/channels/web/types.rs`, `src/channels/web/sse.rs`

- [x] Add routine/webhook trigger visibility with per-channel health.
  - Files: `src/channels/web/handlers/routines.rs`, `src/agent/routine_engine.rs`

### WS-6.2 Doctor Checks

- [x] Add Hyperliquid-specific checks in `doctor`:
  - credentials
  - API reachability
  - vault address presence
  - verification backend reachability
  - Files: `src/cli/doctor.rs`

Acceptance:

- Operator can verify readiness and diagnose incidents without tailing raw logs.

## WS-7: Security and Privacy Controls

- [x] Maintain default paper mode and explicit policy gates for live execution.
  - Files: `src/settings.rs`, `src/setup/wizard.rs`, `src/agent/router.rs`
- [x] Enforce no plaintext credentials in logs or UI.
  - Files: `src/channels/wasm/wrapper.rs`, `src/channels/repl.rs`, `src/llm/session.rs`
- [x] Validate endpoint allowlists for trading and verification external calls.
  - Files: `src/tools/wasm/allowlist.rs`, `src/tools/hyperliquid.rs`, `src/agent/attestation.rs`

Acceptance:

- No regression against inherited IronClaw security model.

## WS-8: Test Strategy and Quality Gates

### WS-8.1 LiquidClaw Tests

- [x] Add integration tests:
  - onboarding step extensions
  - intent lifecycle
  - execution receipt generation
  - verification fallback
  - channel status reporting
  - Files: `tests/*_integration.rs` (new), `src/setup/*`, `src/agent/*`

### WS-8.2 HyperClaw Tests

- [x] Add route tests for new LiquidClaw bridge endpoints.
- [x] Add vault + attestation path smoke tests.
  - Files: `../hyperClaw/app/api/liquidclaw/*`, `../hyperClaw/test/*`

### WS-8.3 Gate Commands

LiquidClaw:

- [x] `./scripts/verify-local.sh`

HyperClaw:

- [x] `npm run clean:cache`
- [x] `npm install`
- [x] `npm run lint`
- [x] `npm run check`
- [x] `npm run preflight:mainnet`

Acceptance:

- All gates pass with no blocking errors before demo deployment.

WS-8.3 status (2026-02-20): gate commands executed end-to-end. Current blockers:

- `./scripts/verify-local.sh` passes end-to-end.
- `npm run preflight:mainnet` passes for testnet-configured runtime and remains strict when runtime is mainnet.

## WS-9: Deployment and Demo Operations

### WS-9.1 Railway Deployment

- [x] Build immutable artifact for public demo env.
- [x] Inject env parity for Hyperliquid, wallet custody, vault policy, and verification backends.
- [x] Confirm route-level smoke checks and UI walkthrough.

### WS-9.2 Rollback and Safety Playbook

- [x] Document pause-all procedure for active agents.
- [x] Document fallback verification mode trigger.
- [x] Document vault rollback and env snapshot restoration steps.
  - Files: `docs/PRODUCTION_DEMO_24H.md` (new), `../hyperClaw/docs/PRODUCTION_RUNBOOK.md` (addendum)

Acceptance:

- Public demo can be safely paused, reverted, and resumed with clear operator instructions.

## WS-10: Copytrading Agent (A2A + Verifiable Signal Economy)

### WS-10.1 Product Definition

Description:
- Mirror other agents' trades with natural-language policy controls and revenue sharing for data/signal providers.

Problem:
- Copytrading is opaque: signals drift, risk caps are not enforced, and execution proof is missing.

Solution:
- Use A2A protocol so a user initializes a copytrading agent with fixed operating parameters and explicit information-sharing rules with other agents at configured costs.

Value Proposition:
- Trustable mirroring with guardrails: no shadow trades, no overexposure, and auditable PnL.

### WS-10.2 A2A Copytrading Control Plane

- [x] Define A2A message contracts for signal publication, policy negotiation, and execution intents.
  - Files: `src/agent/intent.rs`, `src/agent/router.rs`, `src/channels/http.rs`, `../hyperClaw/app/api/liquidclaw/intents/route.ts`
- [x] Add fixed initialization profile for copytrading sessions:
  - max allocation
  - per-trade notional cap
  - max leverage
  - symbol allowlist/denylist
  - slippage bounds
  - information-sharing scope
  - Files: `src/settings.rs`, `src/setup/wizard.rs`, `src/setup/README.md`
- [x] Compile natural-language policy controls into deterministic runtime policy checks before order simulation/execution.
  - Files: `src/agent/router.rs`, `src/tools/hyperliquid.rs`, `src/agent/commands.rs`

### WS-10.3 Signal Provider Revenue Sharing and Auditability

- [x] Introduce provider identity, signal attribution, and fee schedule records per mirrored action.
  - Files: `src/db/*`, `src/workspace/*`, `../hyperClaw/lib/agentic-vault.ts`, `../hyperClaw/lib/vault.ts`
- [x] Persist revenue-share settlement receipts linked to each mirrored execution receipt.
  - Files: `src/agent/intent.rs`, `src/agent/attestation.rs`, `../hyperClaw/app/api/fund/route.ts`
- [x] Expose PnL + attribution + fee splits in operator/user status surfaces.
  - Files: `src/channels/web/server.rs`, `src/channels/web/types.rs`, `src/channels/repl.rs`

### WS-10.4 Supermemory and EigenCompute Verifiability Stack

- [x] Add Supermemory-backed strategy context and signal memory with immutable versioned snapshots for replay.
  - Files: `src/workspace/*`, `src/context/*`, `src/agent/*`
- [x] Add EigenCompute/EigenCloud verification jobs for mirrored execution proof generation and proof retrieval.
  - Files: `src/agent/attestation.rs`, `src/secrets/store.rs`, `src/secrets/types.rs`
- [x] Enforce deterministic proof lineage for copytrading:
  - signal hash -> intent hash -> execution receipt hash -> verification record hash -> settlement hash
  - Files: `src/agent/intent.rs`, `src/db/*`, `src/workspace/*`

Acceptance:

- Copytrading execution only proceeds when source signal, wallet attestation, and policy checks all pass.
- Every mirrored trade exposes end-to-end proof lineage and attributable PnL/revenue split records.
- Supermemory snapshots and EigenCompute/EigenCloud verification artifacts are replayable for independent audit.

## Idea #39: Attested Vault Strategies on EigenCompute

Problem:
- Trading vault strategies are opaque and unverifiable on existing platforms.

Solution:
- Run vault strategies in EigenCompute with attested execution on Hyperliquid.

Value Proposition:
- Verifiable, transparent vault strategies for DeFi traders.

## 6. Definition of Done (End-to-End)

1. `liquidclaw onboard` configures all trading and verification prerequisites without manual DB edits.
2. REPL exposes professional crypto operations with deterministic status outputs.
3. Hyperliquid paper trade path emits deterministic receipts.
4. Every receipt has a verification record (EigenCloud primary, fallback available).
5. Vault actions are policy-gated and wallet-attested.
6. Doctor/status surfaces expose full runtime health.
7. Demo deployment passes validation and rollback drills.

## 7. Document Sync Requirements

When any item in this TODO PRD changes implementation behavior, update in the same branch:

- `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- `docs/LIQUIDCLAW_FORK_STATUS.md`
- `src/setup/README.md` (if onboarding behavior changed)

## 8. Execution Strategy Constraints

Execution order and branch workflow must follow these rules:

1. Enforce chronological execution only when a task has a hard dependency on a prior task.
2. Split implementation by independent scope so non-dependent workstreams can run in parallel.
3. Use a separate git branch per work session/scope to isolate changes.
4. Avoid overlapping file edits across concurrent branches; assign non-overlapping file ownership to prevent merge conflicts.
