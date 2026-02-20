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
