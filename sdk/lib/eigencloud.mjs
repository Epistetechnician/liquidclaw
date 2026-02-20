import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

import { parseEnvFile, upsertEnvFile } from "./env-file.mjs";

const VALID_AUTH_SCHEMES = new Set(["bearer", "api_key", "none"]);
const VALID_NETWORKS = new Set(["mainnet", "testnet"]);

function normalizeAuthScheme(value) {
  const normalized = String(value || "bearer").trim().toLowerCase();
  if (!VALID_AUTH_SCHEMES.has(normalized)) {
    throw new Error("EIGENCLOUD_AUTH_SCHEME must be one of: bearer, api_key, none");
  }
  return normalized;
}

function normalizeNetwork(value) {
  const normalized = String(value || "testnet").trim().toLowerCase();
  if (!VALID_NETWORKS.has(normalized)) {
    throw new Error("HYPERLIQUID_NETWORK must be one of: mainnet, testnet");
  }
  return normalized;
}

function normalizeEndpoint(value) {
  const input = String(value || "").trim();
  if (!input) {
    throw new Error("EIGENCLOUD_ENDPOINT is required");
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("EIGENCLOUD_ENDPOINT must be a valid URL");
  }

  if (!parsed.protocol.startsWith("http")) {
    throw new Error("EIGENCLOUD_ENDPOINT must start with http:// or https://");
  }

  return parsed.toString().replace(/\/$/, "");
}

function normalizePort(value, fallback = 3000) {
  const parsed = Number.parseInt(String(value ?? fallback), 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error("GATEWAY_PORT must be between 1 and 65535");
  }
  return String(parsed);
}

function truthy(value, fallback = false) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function buildEigenCloudEntries(config = {}) {
  const authScheme = normalizeAuthScheme(config.authScheme);
  const gatewayAuthToken =
    config.gatewayAuthToken || crypto.randomBytes(24).toString("hex");

  const endpoint = normalizeEndpoint(config.endpoint);
  const authToken = String(config.authToken || "").trim();

  if (authScheme !== "none" && !authToken) {
    throw new Error(
      `EIGENCLOUD_AUTH_TOKEN is required when EIGENCLOUD_AUTH_SCHEME=${authScheme}`
    );
  }

  const network = normalizeNetwork(config.network);
  const gatewayPort = normalizePort(config.gatewayPort, 3000);
  const gatewayHost = String(config.gatewayHost || "0.0.0.0").trim() || "0.0.0.0";
  const timeoutMs = String(config.timeoutMs || 5000);

  const frontdoorDefault =
    config.frontdoorDefaultInstanceUrl || `/gateway?token=${gatewayAuthToken}`;
  const frontdoorVerifyAppBaseUrl =
    config.frontdoorVerifyAppBaseUrl || "https://verify-sepolia.eigencloud.xyz/app";

  return {
    DATABASE_BACKEND: "libsql",
    LIBSQL_PATH:
      config.libsqlPath || path.join(os.homedir(), ".liquidclaw", "liquidclaw.db"),
    GATEWAY_ENABLED: "true",
    GATEWAY_HOST: gatewayHost,
    GATEWAY_PORT: gatewayPort,
    GATEWAY_AUTH_TOKEN: gatewayAuthToken,
    GATEWAY_FRONTDOOR_ENABLED: "true",
    GATEWAY_FRONTDOOR_REQUIRE_PRIVY: truthy(config.frontdoorRequirePrivy, false)
      ? "true"
      : "false",
    GATEWAY_FRONTDOOR_PRIVY_APP_ID: String(config.frontdoorPrivyAppId || ""),
    GATEWAY_FRONTDOOR_PRIVY_CLIENT_ID: String(config.frontdoorPrivyClientId || ""),
    GATEWAY_FRONTDOOR_POLL_INTERVAL_MS: String(config.frontdoorPollIntervalMs || 1500),
    GATEWAY_FRONTDOOR_VERIFY_APP_BASE_URL: frontdoorVerifyAppBaseUrl,
    GATEWAY_FRONTDOOR_PROVISION_COMMAND: String(config.frontdoorProvisionCommand || ""),
    GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL: frontdoorDefault,
    VERIFICATION_BACKEND: "eigencloud_primary",
    EIGENCLOUD_ENDPOINT: endpoint,
    EIGENCLOUD_AUTH_SCHEME: authScheme,
    EIGENCLOUD_AUTH_TOKEN: authScheme === "none" ? "" : authToken,
    EIGENCLOUD_TIMEOUT_MS: timeoutMs,
    VERIFICATION_FALLBACK_ENABLED: "true",
    VERIFICATION_FALLBACK_REQUIRE_SIGNED_RECEIPTS: "true",
    CLI_ENABLED: "true",
    HYPERLIQUID_NETWORK: network,
    HYPERLIQUID_PAPER_LIVE_POLICY: config.paperLivePolicy || "paper_only",
    RUST_LOG: config.rustLog || "liquidclaw=info",
  };
}

export async function bootstrapEigenCloud(config = {}) {
  const cwd = config.cwd || process.cwd();
  const envFile = path.resolve(cwd, config.envFile || ".env.ecloud");

  const existing = await parseEnvFile(envFile);

  const mergedConfig = {
    endpoint: config.endpoint || existing.EIGENCLOUD_ENDPOINT,
    authScheme: config.authScheme || existing.EIGENCLOUD_AUTH_SCHEME || "bearer",
    authToken: config.authToken || existing.EIGENCLOUD_AUTH_TOKEN,
    gatewayAuthToken: config.gatewayAuthToken || existing.GATEWAY_AUTH_TOKEN,
    gatewayHost: config.gatewayHost || existing.GATEWAY_HOST || "0.0.0.0",
    gatewayPort: config.gatewayPort || existing.GATEWAY_PORT || 3000,
    network: config.network || existing.HYPERLIQUID_NETWORK || "testnet",
    timeoutMs: config.timeoutMs || existing.EIGENCLOUD_TIMEOUT_MS || 5000,
    libsqlPath: config.libsqlPath || existing.LIBSQL_PATH,
    frontdoorRequirePrivy:
      config.frontdoorRequirePrivy ?? existing.GATEWAY_FRONTDOOR_REQUIRE_PRIVY,
    frontdoorPrivyAppId:
      config.frontdoorPrivyAppId ?? existing.GATEWAY_FRONTDOOR_PRIVY_APP_ID ?? "",
    frontdoorPrivyClientId:
      config.frontdoorPrivyClientId ?? existing.GATEWAY_FRONTDOOR_PRIVY_CLIENT_ID ?? "",
    frontdoorPollIntervalMs:
      config.frontdoorPollIntervalMs || existing.GATEWAY_FRONTDOOR_POLL_INTERVAL_MS || 1500,
    frontdoorVerifyAppBaseUrl:
      config.frontdoorVerifyAppBaseUrl ||
      existing.GATEWAY_FRONTDOOR_VERIFY_APP_BASE_URL ||
      "https://verify-sepolia.eigencloud.xyz/app",
    frontdoorProvisionCommand:
      config.frontdoorProvisionCommand || existing.GATEWAY_FRONTDOOR_PROVISION_COMMAND || "",
    frontdoorDefaultInstanceUrl:
      config.frontdoorDefaultInstanceUrl ||
      existing.GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL,
    paperLivePolicy:
      config.paperLivePolicy || existing.HYPERLIQUID_PAPER_LIVE_POLICY || "paper_only",
    rustLog: config.rustLog || existing.RUST_LOG || "liquidclaw=info",
  };

  const entries = buildEigenCloudEntries(mergedConfig);

  if (!config.dryRun) {
    await upsertEnvFile(envFile, entries, {
      header:
        "LiquidClaw EigenCloud bootstrap\nGenerated by liquidclaw npm SDK",
    });
  }

  return {
    envFile,
    entries,
  };
}
