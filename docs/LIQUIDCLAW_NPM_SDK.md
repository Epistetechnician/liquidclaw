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
- Gateway enabled and frontdoor enabled
- `VERIFICATION_BACKEND=eigencloud_primary`
- `VERIFICATION_FALLBACK_ENABLED=true`
- `HYPERLIQUID_PAPER_LIVE_POLICY=paper_only`

Required input:

- `EIGENCLOUD_ENDPOINT`
- `EIGENCLOUD_AUTH_TOKEN` unless `EIGENCLOUD_AUTH_SCHEME=none`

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
