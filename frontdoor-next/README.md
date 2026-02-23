# LiquidClaw Frontdoor Next App

Standalone Next.js frontdoor for wallet-authenticated enclave launch.

## Purpose

- Host a user-facing entrypoint separately from the core LiquidClaw gateway.
- Require wallet connect + Privy authentication before launch.
- Collect mandatory runtime/risk settings.
- Start per-user enclave provisioning via existing gateway frontdoor APIs.
- Poll provisioning state and redirect users to their dedicated gateway URL when ready.

## Environment

Copy `.env.example` to `.env.local` and set:

- `LIQUIDCLAW_GATEWAY_BASE_URL`: base URL of the LiquidClaw gateway exposing `/api/frontdoor/*`.
- `NEXT_PUBLIC_PRIVY_APP_ID`: Privy app id.
- `NEXT_PUBLIC_PRIVY_CLIENT_ID`: optional Privy client id.
- `NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK`: optional `testnet` or `mainnet` default.

## Local run

```bash
cd frontdoor-next
npm install
npm run dev
```

Open `http://localhost:3000`.

## Validation

```bash
npm run lint
npm run build
```

## Railway deploy

`railway.toml` is included. Configure Railway service env vars:

- `LIQUIDCLAW_GATEWAY_BASE_URL`
- `NEXT_PUBLIC_PRIVY_APP_ID`
- `NEXT_PUBLIC_PRIVY_CLIENT_ID` (if used)
- `NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK` (optional)

Deploy root directory: `frontdoor-next`

## Privy wallet troubleshooting

- `Cannot redefine property: ethereum` is an injected-wallet extension conflict (`window.ethereum` ownership). Run a single active EVM wallet extension for this domain.
- Ensure the current deployment domain (for example `*.up.railway.app`) is allowlisted in Privy app settings.
- Ensure the wallet is connected in Privy before submitting launch.
