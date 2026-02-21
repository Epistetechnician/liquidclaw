<p align="center">
  <img src="liquidclaw.png" alt="LiquidClaw" width="200"/>
</p>

<h1 align="center">LiquidClaw</h1>

<p align="center">
  <strong>Verifiable Hyperliquid agent kit built on the IronClaw runtime baseline.</strong>
</p>

<p align="center">
  <a href="#status-snapshot">Status</a> •
  <a href="#what-liquidclaw-is">What It Is</a> •
  <a href="#quick-start-npm-sdk">npm SDK</a> •
  <a href="#quick-start-source">Quick Start</a> •
  <a href="#onboarding-flow-10-steps">Onboarding</a> •
  <a href="#channels-and-interfaces">Channels</a> •
  <a href="#security-model">Security</a> •
  <a href="#development-and-validation">Development</a>
</p>

---

## Status Snapshot

As of **2026-02-19**:

- Fork baseline parity with IronClaw runtime is in place (wizard, CLI surface, channels, sandbox, DB bootstrap, security layers).
- Hyperliquid/verifiability implementation has delivered:
  - Provider-agnostic LLM backend selection and auth/session hardening (MS-0 Track D, partial complete).
  - Crypto-focused REPL command surface, alias canonicalization, typo suggestions, and structured stage/incident status events (WS-2 complete).
  - Typed `IntentEnvelope`, `ExecutionReceipt`, and `VerificationRecord` artifacts, plus Hyperliquid tool integration and HyperClaw bridge routes (WS-3 complete).
- Remaining work is tracked in:
  - `docs/LIQUIDCLAW_E2E_TODO_PRD.md`
  - `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- Demo production release package for external reviewers is tracked in:
  - `docs/EIGEN_REVIEW_DEMO_RELEASE.md`

## What LiquidClaw Is

LiquidClaw is a Rust runtime for personal/operator AI workflows with:

- Hyperliquid-first execution policy and paper/live guardrails.
- Deterministic receipt-oriented workflow artifacts.
- Local-first control plane (REPL + web gateway + optional webhook/channels).
  - When frontdoor mode is enabled, `/` serves wallet/session provisioning and `/gateway` serves the legacy token-auth web UI.
- Multi-layer security (WASM capability sandboxing, secrets isolation, content safety controls).
- Extensible tool/channel system (built-ins, MCP, WASM components).

This repository is not a greenfield rewrite. It is an actively maintained fork baseline with Hyperliquid-native and verifiability layers being added incrementally.

See:

- `docs/LIQUIDCLAW_FORK_STATUS.md`
- `FEATURE_PARITY.md`

## Architecture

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

Canonical architecture reference:

- `docs/LIQUIDCLAW_ARCHITECTURE.md`

Major module roots:

- `src/agent/`
- `src/channels/`
- `src/tools/`
- `src/setup/`
- `src/settings.rs`
- `src/config/`

## Quick Start (npm SDK)

Install and bootstrap locally in one flow:

```bash
npx liquidclaw init \
  --endpoint https://verify.eigencloud.xyz/v1 \
  --auth-token <your_eigencloud_token>
```

This command:

- Resolves/installs a native `liquidclaw` binary for your platform.
- Writes/updates `.env.ecloud` with gateway + EigenCloud verification defaults.
- Runs the onboarding wizard (`liquidclaw onboard`) with that env loaded.

Additional npm SDK docs:

- `docs/LIQUIDCLAW_NPM_SDK.md`

## Quick Start (Source)

Run from the repository root:

```bash
cd liquidclaw
```

Guardrail:
- Running `cargo run` from the parent workspace root (`agentest/`) is unsupported.
- Use the canonical command path below from `liquidclaw/`.

### 1) Developer bootstrap

```bash
./scripts/dev-setup.sh
```

This prepares:

- Rust toolchain prerequisites
- `wasm32-wasip2` target
- `wasm-tools`
- `cargo check` and default test pass

### 2) Run onboarding

```bash
~/.cargo/bin/cargo +1.92.0 run -- onboard
```

### 3) Start LiquidClaw

```bash
~/.cargo/bin/cargo +1.92.0 run
```

### 4) Startup preflight

```bash
~/.cargo/bin/cargo +1.92.0 run -- doctor startup
```

Default behavior:

- Runs the agent runtime (`run` command path).
- Starts enabled channels (REPL, gateway, optional HTTP/WASM channels).
- If gateway is enabled, startup logs include a URL with bearer token query param:
  - `http://<host>:<port>/?token=<generated-or-configured-token>`

## Prerequisites

- Rust **1.92+** (`rust-toolchain.toml` / local verification script target: `1.92.0`)
- One database backend:
  - PostgreSQL 15+ (with `pgvector` for semantic search), or
  - libSQL/Turso
- Optional but commonly needed:
  - Docker (sandbox jobs)
  - `ngrok`/`cloudflared`/`tailscale` (tunnel/webhook scenarios)

## Onboarding Flow (10 Steps)

The onboarding wizard is the authoritative runtime setup path:

```bash
liquidclaw onboard
```

Specified in `src/setup/README.md` with current 10-step flow:

1. Database connection
2. Security/master key
3. Inference provider
4. Model selection
5. Embeddings
6. Channel configuration
7. Heartbeat
8. Hyperliquid runtime profile
9. Wallet and vault policy
10. Verification backend

### Supported LLM backends

- `nearai`
- `anthropic`
- `openai`
- `ollama`
- `openai_compatible`
- `tinfoil`

### Configuration layering

- Env vars override DB/defaults.
- Bootstrap env is persisted to: `~/.liquidclaw/.env`
- Full settings are persisted in the DB `settings` table.

## Channels and Interfaces

### REPL

- Always available unless disabled explicitly.
- Includes crypto-focused command surface (`/positions`, `/exposure`, `/funding`, `/vault ...`, `/risk`, `/pause-agent`, `/resume-agent`, `/verify`, `/receipts`).
- `/funding` supports bridge-backed testnet actions: `status`, `provision`, `fund`, `agent-balance`, `operator-balance`.
- `/vault` supports:
  - bridge-backed testnet actions: `status`, `create`, `deposit`, `withdraw`, `set-address`
  - local attested strategy execution: `run` / `execute`
- Includes typo-tolerant slash command suggestions and structured runtime stage rendering.

Example attested strategy flow:

```text
/vault run BTC-USD buy 250 50000 --attestation <64-char-lowercase-hex>
/verify latest
/receipts all
```

### Web Gateway

- Enabled by default (`GATEWAY_ENABLED=true` unless overridden).
- Default bind: `127.0.0.1:3000`.
- Includes chat, jobs, memory, routines, extensions, skills, settings, logs, and gateway status routes.
- Auth: bearer token middleware on protected routes.

Public health route:

- `GET /api/health`

OpenAI-compatible routes (protected):

- `POST /v1/chat/completions`
- `GET /v1/models`

### HTTP Webhook Channel

Enable by setting `HTTP_HOST` and/or `HTTP_PORT` (default port `8080` when enabled).

### WASM Channels

- Loaded from `~/.liquidclaw/channels` by default.
- Bundled Telegram channel can be installed by onboarding flow.
- Custom channels follow `docs/BUILDING_CHANNELS.md`.

### Telegram + Pairing

Telegram setup guide:

- `docs/TELEGRAM_SETUP.md`

Pairing commands:

```bash
liquidclaw pairing list telegram
liquidclaw pairing list telegram --json
liquidclaw pairing approve telegram <PAIR_CODE>
```

## CLI Surface

Top-level commands:

- `run` (default when no subcommand)
- `onboard`
- `config`
- `tool`
- `mcp`
- `memory`
- `pairing`
- `service`
- `doctor`
- `status`

Useful examples:

```bash
# Runtime diagnostics
liquidclaw status
liquidclaw doctor

# Config
liquidclaw config list
liquidclaw config get agent.max_parallel_jobs
liquidclaw config set heartbeat.enabled true

# Memory workspace
liquidclaw memory status
liquidclaw memory search "risk limit"
liquidclaw memory tree

# WASM tools
liquidclaw tool list
liquidclaw tool install ./tools-src/<tool>

# MCP
liquidclaw mcp list
liquidclaw mcp add <name> <url>
liquidclaw mcp auth <name>
```

## Hyperliquid and Verifiability Surfaces

Implemented runtime surfaces:

- `src/agent/intent.rs`
  - Typed intent/execution/verification artifacts.
- `src/tools/hyperliquid.rs`
  - Deterministic paper execution simulation with immutable receipt generation.
- `src/settings.rs`
  - Hyperliquid runtime profile, wallet/vault policy, verification backend settings.

Bridge route contracts (HyperClaw side):

- `app/api/liquidclaw/intents/route.ts`
- `app/api/liquidclaw/execute/route.ts`
- `app/api/liquidclaw/verify/route.ts`
- `app/api/liquidclaw/runs/[id]/route.ts`

Execution planning and acceptance gates:

- `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- `docs/LIQUIDCLAW_E2E_TODO_PRD.md`

## Security Model

Core controls:

- WASM capability sandbox for tools/channels.
- HTTP allowlisting and rate limits in capability descriptors.
- Secret placeholder injection at host boundary; secrets are not exposed to guest binaries.
- Prompt-injection defense and sanitization pipeline.
- Encrypted secret storage with OS keychain or env master key path.
- Containerized execution path for sandbox jobs (orchestrator/worker).

Reference code:

- `src/tools/wasm/`
- `src/channels/wasm/`
- `src/safety/`
- `src/secrets/`
- `src/sandbox/`

## Key Environment Variables

Core runtime:

- `DATABASE_BACKEND` (`postgres` or `libsql`)
- `DATABASE_URL` (required for postgres backend)
- `LIBSQL_PATH`, `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN` (libSQL/Turso path)
- `LLM_BACKEND`
- Provider-specific API/session vars (for chosen backend)

Gateway/channels:

- `GATEWAY_ENABLED`, `GATEWAY_HOST`, `GATEWAY_PORT`, `GATEWAY_AUTH_TOKEN`
- `GATEWAY_FRONTDOOR_ENABLED`, `GATEWAY_FRONTDOOR_REQUIRE_PRIVY`, `GATEWAY_FRONTDOOR_PRIVY_APP_ID`, `GATEWAY_FRONTDOOR_PRIVY_CLIENT_ID`
- `GATEWAY_FRONTDOOR_PROVISION_COMMAND`, `GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL`
- `GATEWAY_FRONTDOOR_VERIFY_APP_BASE_URL`, `GATEWAY_FRONTDOOR_SESSION_TTL_SECS`, `GATEWAY_FRONTDOOR_POLL_INTERVAL_MS`
- `ECLOUD_FRONTDOOR_IMAGE_REF`, `ECLOUD_FRONTDOOR_ENV_FILE`, `ECLOUD_FRONTDOOR_INSTANCE_TYPE`, `ECLOUD_FRONTDOOR_INSTANCE_PORT`
- `HTTP_HOST`, `HTTP_PORT`, `HTTP_WEBHOOK_SECRET`
- `WASM_CHANNELS_DIR`, `WASM_CHANNELS_ENABLED`

Hyperliquid profile:

- `HYPERLIQUID_NETWORK`
- `HYPERLIQUID_API_BASE_URL`
- `HYPERLIQUID_WS_URL`
- `HYPERLIQUID_TIMEOUT_MS`
- `HYPERLIQUID_MAX_RETRIES`
- `HYPERLIQUID_RETRY_BACKOFF_MS`
- `HYPERLIQUID_PAPER_LIVE_POLICY`

Wallet/vault policy:

- `HYPERLIQUID_CUSTODY_MODE`
- `HYPERLIQUID_OPERATOR_WALLET_ADDRESS`
- `HYPERLIQUID_USER_WALLET_ADDRESS`
- `HYPERLIQUID_VAULT_ADDRESS`
- `HYPERLIQUID_MAX_POSITION_SIZE_USD`
- `HYPERLIQUID_LEVERAGE_CAP`
- `HYPERLIQUID_KILL_SWITCH_ENABLED`
- `HYPERLIQUID_KILL_SWITCH_BEHAVIOR`

Verification backend:

- `VERIFICATION_BACKEND`
- `EIGENCLOUD_ENDPOINT`
- `EIGENCLOUD_AUTH_SCHEME`
- `EIGENCLOUD_AUTH_TOKEN`
- `EIGENCLOUD_TIMEOUT_MS`
- `VERIFICATION_FALLBACK_ENABLED`
- `VERIFICATION_FALLBACK_SIGNING_KEY_ID`
- `VERIFICATION_FALLBACK_CHAIN_PATH`
- `VERIFICATION_FALLBACK_REQUIRE_SIGNED_RECEIPTS`

HyperClaw bridge (required for `/funding` and mutating `/vault` actions):

- `HYPERCLAW_BASE_URL` (or `HYPERCLAW_BRIDGE_URL`)
- `HYPERCLAW_API_KEY` (or `MCP_API_KEY`)

Use `.env.example` and `src/setup/README.md` as authoritative references for bootstrapping and semantics.

## Development and Validation

### Fast local checks

```bash
cargo fmt --all --check
cargo check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features -- --nocapture
```

### Full local verification script

```bash
./scripts/verify-local.sh
```

This script validates toolchain, formatting, compile, lint, tests, and rebrand sweep.

### Eigen Cloud E2E foundation preflight

```bash
./scripts/verify-ecloud-foundation.sh .env.ecloud
```

This script enforces deployment-critical env requirements and runs strict doctor checks.

### Build all bundled artifacts

```bash
./scripts/build-all.sh
```

When changing Telegram channel source, run `./channels-src/telegram/build.sh` before rebuilding the main binary so bundled WASM bytes stay aligned with source.

## Documentation Index

- Fork status: `docs/LIQUIDCLAW_FORK_STATUS.md`
- Product directive: `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- Execution checklist: `docs/LIQUIDCLAW_E2E_TODO_PRD.md`
- Local verification: `docs/LOCAL_VERIFICATION.md`
- Channel builds: `docs/BUILDING_CHANNELS.md`
- Telegram setup: `docs/TELEGRAM_SETUP.md`
- Frontdoor provisioning flow: `docs/FRONTDOOR_ENCLAVE_FLOW.md`
- Setup specification: `src/setup/README.md`
- Parity tracking: `FEATURE_PARITY.md`
- Changelog: `CHANGELOG.md`

## License

Licensed under either of:

- Apache License, Version 2.0 (`LICENSE-APACHE`)
- MIT (`LICENSE-MIT`)

at your option.
