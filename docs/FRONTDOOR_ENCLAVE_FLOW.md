# LiquidClaw Frontdoor Enclave Flow

This document defines the user-facing launch flow for the shared LiquidClaw gateway when frontdoor mode is enabled.

## Goal

Expose a production entrypoint where users:

1. Connect wallet (Privy-linked EVM wallet flow).
2. Sign a mandatory authorization challenge.
3. Complete required risk/runtime configuration.
4. Trigger per-user enclave provisioning.
5. Get redirected to their personal instance URL when ready.

## Enable Frontdoor

Set the gateway env flags:

```bash
GATEWAY_FRONTDOOR_ENABLED=true
GATEWAY_FRONTDOOR_REQUIRE_PRIVY=true
GATEWAY_FRONTDOOR_PRIVY_APP_ID=<privy_app_id>
GATEWAY_FRONTDOOR_SESSION_TTL_SECS=900
GATEWAY_FRONTDOOR_POLL_INTERVAL_MS=1500
```

Configure one provisioning path:

1. Command-based provisioning (recommended for per-user enclave creation)
2. Static fallback URL (shared instance redirect)

### Command Provisioning

`GATEWAY_FRONTDOOR_PROVISION_COMMAND` is executed by `/bin/sh -c`.

The command **must print** the created instance URL to stdout (either plain URL line or JSON payload with `instance_url`, `url`, or `gateway_url`).

Template placeholders:

- `{session_id}`
- `{wallet_address}`
- `{privy_user_id}`
- `{chain_id}`
- `{version}`
- `{profile_name}`
- `{config_json}`
- `{config_b64}`

Example:

```bash
GATEWAY_FRONTDOOR_PROVISION_COMMAND=/app/scripts/provision-user.sh --wallet '{wallet_address}' --session '{session_id}' --config '{config_b64}'
```

### Static Fallback URL

If dynamic provisioning is not enabled, set:

```bash
GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL=https://verify-sepolia.eigencloud.xyz/app/<app-id>
```

## API Contract

Public (no gateway token required):

- `GET /api/frontdoor/bootstrap`
- `POST /api/frontdoor/challenge`
- `POST /api/frontdoor/verify`
- `GET /api/frontdoor/session/{session_id}`

The root UI (`/`) auto-switches to the frontdoor page when frontdoor mode is enabled.

Legacy gateway UI remains reachable at `/gateway` (token auth still required).

## Session Versioning

Each wallet increments a version counter (`v1`, `v2`, ...). Latest session metadata is persisted to:

`~/.liquidclaw/frontdoor/wallet_sessions.json`

Stored fields per wallet:

- latest version
- latest instance URL
- latest profile name
- update timestamp

## Required User Config

Before provisioning, users must supply:

- `profile_name`
- `hyperliquid_network`
- `paper_live_policy`
- `max_position_size_usd`
- `leverage_cap`
- `accept_terms=true`

Optional:

- `enable_memory`
