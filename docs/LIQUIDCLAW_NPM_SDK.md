# LiquidClaw npm SDK

This document defines the npm-distributed SDK/CLI wrapper that lets operators run
LiquidClaw locally with one install path.

## Install

```bash
npm install liquidclaw
```

Or one-shot:

```bash
npx liquidclaw <command>
```

## Core commands

- `liquidclaw <native-command> [args...]`
  - Passes arguments directly to the native Rust `liquidclaw` binary.
- `liquidclaw wizard [--env-file <path>] [-- <onboard-args...>]`
  - Alias for `liquidclaw onboard`.
- `liquidclaw bootstrap-eigencloud [options]`
  - Generates/updates local EigenCloud runtime env (default file: `.env.ecloud`).
- `liquidclaw init [options] [-- <onboard-args...>]`
  - Executes EigenCloud bootstrap and then runs onboarding wizard.

## Production bootstrap defaults

`bootstrap-eigencloud` writes validated defaults for local bring-up:

- `DATABASE_BACKEND=libsql`
- `LIBSQL_PATH=~/.liquidclaw/liquidclaw.db`
- `LLM_BACKEND=anthropic`
- `ANTHROPIC_BASE_URL=https://api.minimax.io/anthropic`
- `ANTHROPIC_MODEL=MiniMax-M2.5`
- Gateway enabled and frontdoor enabled
- `VERIFICATION_BACKEND=eigencloud_primary`
- `VERIFICATION_FALLBACK_ENABLED=true`
- `VERIFICATION_FALLBACK_SIGNING_KEY_ID=liquidclaw-local-fallback-v1`
- `VERIFICATION_FALLBACK_CHAIN_PATH=~/.liquidclaw/receipts/receipt-chain.ndjson`
- `HYPERLIQUID_PAPER_LIVE_POLICY=paper_only`
- `HYPERLIQUID_CUSTODY_MODE=operator_wallet`
- `HYPERLIQUID_OPERATOR_WALLET_ADDRESS=0x000...0001` (safe placeholder)
- `HYPERLIQUID_VAULT_ADDRESS=0x000...0002` (safe placeholder)
- `HYPERLIQUID_MAX_POSITION_SIZE_USD=1000`
- `HYPERLIQUID_LEVERAGE_CAP=2`
- `HYPERLIQUID_KILL_SWITCH_ENABLED=true`
- `HYPERLIQUID_KILL_SWITCH_BEHAVIOR=pause_agent`

Required input:

- `EIGENCLOUD_ENDPOINT`
- `EIGENCLOUD_AUTH_TOKEN` unless `EIGENCLOUD_AUTH_SCHEME=none`

Optional MiniMax overrides:

- `--anthropic-api-key`
- `--anthropic-model`
- `--anthropic-base-url`
- `--llm-backend` (defaults to `anthropic`)

## Binary resolution strategy

At execution time, SDK resolves the runtime binary in this order:

1. `LIQUIDCLAW_BINARY_PATH` if provided.
2. SDK local binary cache (`sdk/.bin/liquidclaw`).
3. Existing binary from `PATH`.
4. GitHub release artifact download for current platform.
5. `cargo install liquidclaw --locked` fallback.

If all fail, the command exits with an explicit resolution error.

## Example

```bash
npx liquidclaw init \
  --endpoint https://verify.eigencloud.xyz/v1 \
  --auth-scheme bearer \
  --auth-token "$EIGENCLOUD_AUTH_TOKEN" \
  --network testnet
```

This creates/updates `.env.ecloud` and launches `liquidclaw onboard` with that env loaded.
