# Frontdoor Next Railway Deployment

This document defines how to deploy the standalone Next.js frontdoor app at `frontdoor-next/`.

## Purpose

Deploy a user-facing frontdoor separately from the LiquidClaw runtime while keeping the same backend provisioning contract.

Flow:

1. User connects EVM wallet.
2. User authenticates with Privy wallet login/connect.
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

## Railway + eCloud Unison Deployment

Use the operator script from repository root:

```bash
./scripts/deploy-railway-ecloud-unison.sh --env-file .env.ecloud
```

The script performs, in order:

1. Links `frontdoor-next` to the target Railway project/service.
2. Creates the Railway service if missing (`RAILWAY_SERVICE_NAME`, default `liquidclaw-frontdoor-next`).
3. Sets Railway runtime envs for frontdoor:
   - `LIQUIDCLAW_GATEWAY_BASE_URL`
   - `NEXT_PUBLIC_PRIVY_APP_ID`
   - `NEXT_PUBLIC_PRIVY_CLIENT_ID` (if set)
   - `NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK`
   - `LIQUIDCLAW_DEPLOY_VERSION` (git SHA marker)
4. Deploys the Railway service (`railway up --detach`).
5. Pings Railway and eCloud health endpoints and fails fast on unhealthy responses.

### Unison script env contract

Required:

- `RAILWAY_PROJECT_ID`
- `GATEWAY_FRONTDOOR_PRIVY_APP_ID` (or `RAILWAY_NEXT_PUBLIC_PRIVY_APP_ID`)
- One of:
  - `UNISON_GATEWAY_BASE_URL`
  - `ECLOUD_GATEWAY_BASE_URL`
  - `LIQUIDCLAW_GATEWAY_BASE_URL`
  - `ECLOUD_APP_ID` (script derives `http://<instance-ip>:<port>`)

Optional:

- `RAILWAY_SERVICE_NAME` (default: `liquidclaw-frontdoor-next`)
- `RAILWAY_ENVIRONMENT_NAME` (default: `production`)
- `RAILWAY_WORKSPACE`
- `RAILWAY_NEXT_PUBLIC_PRIVY_CLIENT_ID`
- `RAILWAY_FRONTDOOR_DEFAULT_NETWORK` (default: `HYPERLIQUID_NETWORK` or `testnet`)
- `UNISON_RELEASE_VERSION`
- `ECLOUD_ENV` (default: `sepolia`)
- `ECLOUD_GATEWAY_PORT` (default: `3000`)
- `ECLOUD_APP_ID` / `LIQUIDCLAW_ECLOUD_APP_ID` for status checks

Ping-only mode:

```bash
./scripts/deploy-railway-ecloud-unison.sh --env-file .env.ecloud --ping-only
```

Skip eCloud HTTP check (still checks app running when `ECLOUD_APP_ID` is set):

```bash
./scripts/deploy-railway-ecloud-unison.sh --env-file .env.ecloud --skip-ecloud-http-ping
```

Standalone ping script:

```bash
./scripts/ping-production-deployment.sh --env-file .env.ecloud
```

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
