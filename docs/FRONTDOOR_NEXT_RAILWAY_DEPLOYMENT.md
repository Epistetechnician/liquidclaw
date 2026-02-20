# Frontdoor Next Railway Deployment

This document defines how to deploy the standalone Next.js frontdoor app at `frontdoor-next/`.

## Purpose

Deploy a user-facing frontdoor separately from the LiquidClaw runtime while keeping the same backend provisioning contract.

Flow:

1. User connects EVM wallet.
2. User authenticates with Privy SIWE.
3. User signs launch challenge.
4. User submits mandatory risk/runtime configuration.
5. Frontdoor polls session status.
6. User is redirected only when session status is `ready` with valid destination URL.

## Runtime Contract

`frontdoor-next` does not provision enclaves directly. It proxies to the LiquidClaw gateway frontdoor endpoints:

- `GET /api/frontdoor/bootstrap`
- `POST /api/frontdoor/challenge`
- `POST /api/frontdoor/verify`
- `GET /api/frontdoor/session/{session_id}`

Proxy implementation is in:

- `frontdoor-next/app/api/frontdoor/_shared/proxy.ts`
- `frontdoor-next/app/api/frontdoor/*`

## Required Environment Variables

Frontdoor service:

- `LIQUIDCLAW_GATEWAY_BASE_URL`
- `NEXT_PUBLIC_PRIVY_APP_ID`
- `NEXT_PUBLIC_PRIVY_CLIENT_ID` (optional)
- `NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK` (optional: `testnet` or `mainnet`)

Gateway service (already required for frontdoor backend):

- `GATEWAY_FRONTDOOR_ENABLED=true`
- `GATEWAY_FRONTDOOR_REQUIRE_PRIVY=true`
- `GATEWAY_FRONTDOOR_PRIVY_APP_ID`
- `GATEWAY_FRONTDOOR_PROVISION_COMMAND` or `GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL`

## Railway Deployment

1. Create a dedicated Railway service from this repository.
2. Set root directory to `frontdoor-next`.
3. Keep `railway.toml` defaults:
   - Nixpacks build
   - start command `npm run start`
4. Configure required env vars listed above.
5. Deploy.

## Local Validation Commands

From `frontdoor-next/`:

```bash
npm install
npm run lint
npm run build
npm run dev -p 4100
```

Proxy smoke test with a mock gateway:

```bash
node -e 'require("http").createServer((req,res)=>{if(req.url==="/api/frontdoor/bootstrap"){res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({enabled:true,require_privy:true,poll_interval_ms:1500,mandatory_steps:["connect_wallet"]}));return;}res.writeHead(404);res.end();}).listen(4300)'
LIQUIDCLAW_GATEWAY_BASE_URL=http://127.0.0.1:4300 npm run start -p 4101
curl http://127.0.0.1:4101/api/frontdoor/bootstrap
```
