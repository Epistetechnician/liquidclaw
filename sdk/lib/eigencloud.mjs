import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

import { parseEnvFile, upsertEnvFile } from "./env-file.mjs";

const VALID_AUTH_SCHEMES = new Set(["bearer", "api_key", "none"]);
const VALID_NETWORKS = new Set(["mainnet", "testnet"]);
const DEFAULT_OPERATOR_WALLET_ADDRESS = "0x0000000000000000000000000000000000000001";
const DEFAULT_VAULT_ADDRESS = "0x0000000000000000000000000000000000000002";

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
  const llmBackend = String(config.llmBackend || "anthropic").trim() || "anthropic";
  const anthropicBaseUrl =
    String(config.anthropicBaseUrl || "https://api.minimax.io/anthropic").trim() ||
    "https://api.minimax.io/anthropic";
  const anthropicModel = String(config.anthropicModel || "MiniMax-M2.5").trim() || "MiniMax-M2.5";
  const anthropicApiKey = String(config.anthropicApiKey || "").trim();

  const frontdoorDefault =
    config.frontdoorDefaultInstanceUrl || `/gateway?token=${gatewayAuthToken}`;
  const frontdoorVerifyAppBaseUrl =
    config.frontdoorVerifyAppBaseUrl || "https://verify-sepolia.eigencloud.xyz/app";
  const fallbackChainPath =
    config.verificationFallbackChainPath ||
    path.join(os.homedir(), ".liquidclaw", "receipts", "receipt-chain.ndjson");
  const custodyMode = String(config.custodyMode || "operator_wallet").trim() || "operator_wallet";
  const operatorWalletAddress =
    String(config.operatorWalletAddress || DEFAULT_OPERATOR_WALLET_ADDRESS).trim() ||
    DEFAULT_OPERATOR_WALLET_ADDRESS;
  const userWalletAddress = String(config.userWalletAddress || "").trim();
  const vaultAddress = String(config.vaultAddress || DEFAULT_VAULT_ADDRESS).trim() || DEFAULT_VAULT_ADDRESS;
  const maxPositionSizeUsd = String(config.maxPositionSizeUsd || 1000);
  const leverageCap = String(config.leverageCap || 2);
  const killSwitchEnabled = truthy(config.killSwitchEnabled, true) ? "true" : "false";
  const killSwitchBehavior = String(config.killSwitchBehavior || "pause_agent").trim() || "pause_agent";
  const fallbackSigningKeyId =
    String(config.verificationFallbackSigningKeyId || "liquidclaw-local-fallback-v1").trim() ||
    "liquidclaw-local-fallback-v1";

  return {
    DATABASE_BACKEND: "libsql",
    LIBSQL_PATH:
      config.libsqlPath || path.join(os.homedir(), ".liquidclaw", "liquidclaw.db"),
    LLM_BACKEND: llmBackend,
    ANTHROPIC_API_KEY: anthropicApiKey,
    ANTHROPIC_BASE_URL: anthropicBaseUrl,
    ANTHROPIC_MODEL: anthropicModel,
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
    VERIFICATION_FALLBACK_SIGNING_KEY_ID: fallbackSigningKeyId,
    VERIFICATION_FALLBACK_CHAIN_PATH: fallbackChainPath,
    VERIFICATION_FALLBACK_REQUIRE_SIGNED_RECEIPTS: "true",
    CLI_ENABLED: "true",
    HYPERLIQUID_NETWORK: network,
    HYPERLIQUID_PAPER_LIVE_POLICY: config.paperLivePolicy || "paper_only",
    HYPERLIQUID_CUSTODY_MODE: custodyMode,
    HYPERLIQUID_OPERATOR_WALLET_ADDRESS: operatorWalletAddress,
    HYPERLIQUID_USER_WALLET_ADDRESS: userWalletAddress,
    HYPERLIQUID_VAULT_ADDRESS: vaultAddress,
    HYPERLIQUID_MAX_POSITION_SIZE_USD: maxPositionSizeUsd,
    HYPERLIQUID_LEVERAGE_CAP: leverageCap,
    HYPERLIQUID_KILL_SWITCH_ENABLED: killSwitchEnabled,
    HYPERLIQUID_KILL_SWITCH_BEHAVIOR: killSwitchBehavior,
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
    llmBackend: config.llmBackend || existing.LLM_BACKEND || "anthropic",
    anthropicApiKey: config.anthropicApiKey || existing.ANTHROPIC_API_KEY || "",
    anthropicBaseUrl:
      config.anthropicBaseUrl ||
      existing.ANTHROPIC_BASE_URL ||
      "https://api.minimax.io/anthropic",
    anthropicModel: config.anthropicModel || existing.ANTHROPIC_MODEL || "MiniMax-M2.5",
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
    custodyMode: config.custodyMode || existing.HYPERLIQUID_CUSTODY_MODE || "operator_wallet",
    operatorWalletAddress:
      config.operatorWalletAddress ||
      existing.HYPERLIQUID_OPERATOR_WALLET_ADDRESS ||
      DEFAULT_OPERATOR_WALLET_ADDRESS,
    userWalletAddress: config.userWalletAddress || existing.HYPERLIQUID_USER_WALLET_ADDRESS || "",
    vaultAddress:
      config.vaultAddress || existing.HYPERLIQUID_VAULT_ADDRESS || DEFAULT_VAULT_ADDRESS,
    maxPositionSizeUsd:
      config.maxPositionSizeUsd || existing.HYPERLIQUID_MAX_POSITION_SIZE_USD || 1000,
    leverageCap: config.leverageCap || existing.HYPERLIQUID_LEVERAGE_CAP || 2,
    killSwitchEnabled:
      config.killSwitchEnabled ?? existing.HYPERLIQUID_KILL_SWITCH_ENABLED ?? true,
    killSwitchBehavior:
      config.killSwitchBehavior || existing.HYPERLIQUID_KILL_SWITCH_BEHAVIOR || "pause_agent",
    verificationFallbackSigningKeyId:
      config.verificationFallbackSigningKeyId ||
      existing.VERIFICATION_FALLBACK_SIGNING_KEY_ID ||
      "liquidclaw-local-fallback-v1",
    verificationFallbackChainPath:
      config.verificationFallbackChainPath || existing.VERIFICATION_FALLBACK_CHAIN_PATH,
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
