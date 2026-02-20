# LiquidClaw Fork Status

## What this fork includes

`liquidclaw` is now a direct fork baseline of the full `ironclaw` runtime, including:

- Interactive setup/onboarding wizard (`liquidclaw onboard`)
- Full CLI command surface (`tool`, `mcp`, `memory`, `pairing`, `service`, `doctor`, `status`)
- REPL channel and web/gateway channels
- Database bootstrap and settings flow
- Existing security and sandbox layers

The fork was performed by syncing the complete source tree and rebadging runtime identity from `ironclaw` to `liquidclaw`.

## Rebrand changes applied

- Crate/package name: `liquidclaw`
- CLI command name: `liquidclaw`
- User-facing docs/help strings updated to `LiquidClaw`
- Default local state paths updated to `~/.liquidclaw`

## Current scope

This commit is a parity fork baseline. It preserves upstream behavior and setup flow so new Hyperliquid-native behavior can be layered without rebuilding operator UX and onboarding mechanics.

## Architecture Reference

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

## Recent onboarding behavior updates (2026-02-19)

- Ollama now respects the Step 4 selected model when `OLLAMA_MODEL` is not set.
- Bootstrap `.env` now persists selected model for Ollama (`OLLAMA_MODEL`) and OpenAI-compatible (`LLM_MODEL`) backends.
- Step 9 wallet flow now enforces complete custody/address requirements before allowing "keep current".
- Step 9 wallet flow now supports per-role wallet provisioning:
  - Keep current valid wallet address
  - Add existing wallet address
  - Create a new local wallet address (paper/dev scaffold)
- Web gateway UI now includes a Hyperliquid Ops dashboard tab with:
  - Hyperliquid runtime, wallet/vault policy, and verification/EigenCloud visibility
  - Attestation and verifiability readiness checklist
  - Strategy/backtesting and Supermemory-oriented quick action staging

## npm SDK packaging updates (2026-02-20)

- Added npm SDK package at `sdk/` for `npm install liquidclaw` and `npx liquidclaw`.
- Added `liquidclaw init` command path to run EigenCloud bootstrap and onboarding wizard in one flow.
- Added `liquidclaw bootstrap-eigencloud` command to generate/update `.env.ecloud` with validated verification and gateway defaults.
- Added native binary resolution strategy for npm users (cached binary, PATH, release download, cargo fallback).

## Frontdoor security and launch updates (2026-02-20)

- Frontdoor verify now enforces cryptographic wallet ownership by recovering signer address from the EIP-191 challenge signature before provisioning.
- Provision command placeholder rendering now uses environment-variable binding instead of raw shell string interpolation to reduce command-injection exposure.
- Frontdoor provision script now emits gateway token via URL fragment (`#token=...`) and gateway web UI auto-auth accepts fragment tokens, reducing token leakage in request URLs/referrers.

## Onboarding reliability updates (2026-02-20)

- Step 1 (PostgreSQL) now offers local Docker bootstrap when no reachable database is available, including readiness wait and automatic default local URL wiring.
- After database selection, the wizard now hydrates existing settings from the active database before rendering "Keep current ..." prompts.

## Response formatting policy update (2026-02-20)

- Updated runtime conversation prompt guidelines to enforce cleaner markdown output quality by default:
  - no emoji/decorative heading markers
  - concise sectioned formatting with consistent spacing
  - compact tables/bullets for structured plans and metrics

## WS-2 command output update (2026-02-20)

- `/positions`, `/vault`, and `/risk` now return structured markdown status surfaces backed by runtime policy settings and persisted copytrade audit telemetry.
- Placeholder one-line workflow acknowledgements for those commands were removed.

## Connector health surface update (2026-02-20)

- Added dual-connector runtime probing for:
  - native Hyperliquid API reachability (`POST /info` meta probe)
  - HyperClaw bridge availability (`/api/health`) and MCP auth (`/api/mcp`)
- `/positions`, `/vault`, and `/risk` now append live connector health state/details.
- Added `/connectors` command for direct bridge/native connectivity diagnostics.

## Ongoing implementation PRD

Active execution planning and scope control now live in:

- `docs/LIQUIDCLAW_VERIFIABLE_HL_AGENT_KIT_PRD.md`
- `docs/LIQUIDCLAW_E2E_TODO_PRD.md`

Treat that PRD as the authoritative implementation document for Hyperliquid-native and verifiability work.

## Hyperliquid-native work to layer next

1. Add Hyperliquid-first account/trading configuration into onboarding prompts.
2. Add signer/policy configuration gates for live order execution.
3. Add verifiable action ledger and intent receipts as first-class runtime artifacts.
4. Add Hyperliquid-specific status/doctor checks.
5. Add integration tests for market data, order intents, and audit chain verification.
