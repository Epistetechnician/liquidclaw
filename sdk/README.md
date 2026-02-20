# liquidclaw npm SDK

Install:

```bash
npm install liquidclaw
```

Quick start:

```bash
npx liquidclaw init --endpoint https://verify.eigencloud.xyz/v1 --auth-token <token>
```

This package provides:

- Native LiquidClaw CLI passthrough (`npx liquidclaw status`, `npx liquidclaw doctor`, etc.)
- `wizard` alias for onboarding (`npx liquidclaw wizard`)
- `bootstrap-eigencloud` for local `.env.ecloud` provisioning
- `init` to run bootstrap + onboarding in one flow

If a native binary is not already available, the SDK attempts:

1. GitHub release download for the current OS/arch.
2. `cargo install liquidclaw --locked` fallback.

You can pin a custom binary via `LIQUIDCLAW_BINARY_PATH`.
