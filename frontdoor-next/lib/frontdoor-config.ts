import type { FrontdoorFormState, FrontdoorUserConfig } from "@/lib/frontdoor-types";

const NETWORK_DEFAULT =
  process.env.NEXT_PUBLIC_FRONTDOOR_DEFAULT_NETWORK === "mainnet" ? "mainnet" : "testnet";

export function defaultFormState(): FrontdoorFormState {
  return {
    profile_name: "alpha-user-v1",
    hyperliquid_network: NETWORK_DEFAULT,
    paper_live_policy: "paper_only",
    hyperliquid_api_base_url: "",
    hyperliquid_ws_url: "",
    request_timeout_ms: "10000",
    max_retries: "3",
    retry_backoff_ms: "500",
    max_position_size_usd: "1000",
    leverage_cap: "2",
    max_allocation_usd: "1000",
    per_trade_notional_cap_usd: "100",
    max_leverage: "2",
    max_slippage_bps: "50",
    symbol_allowlist: "BTC,ETH,SOL",
    symbol_denylist: "",
    custody_mode: "operator_wallet",
    operator_wallet_address: "",
    user_wallet_address: "",
    vault_address: "",
    information_sharing_scope: "signals_only",
    kill_switch_enabled: true,
    kill_switch_behavior: "pause_agent",
    enable_memory: true,
    gateway_auth_key: "",
    eigencloud_auth_key: "",
    verification_backend: "eigencloud_primary",
    verification_eigencloud_endpoint: "",
    verification_eigencloud_auth_scheme: "bearer",
    verification_eigencloud_timeout_ms: "5000",
    verification_fallback_enabled: true,
    verification_fallback_signing_key_id: "",
    verification_fallback_chain_path: "",
    verification_fallback_require_signed_receipts: true,
    accept_terms: false
  };
}

export function parseConfig(
  form: FrontdoorFormState,
  connectedWalletAddress: string
): FrontdoorUserConfig {
  const profile_name = readRequiredString(form.profile_name, "Profile name");
  const request_timeout_ms = readInteger(form.request_timeout_ms, "Request timeout", 1000, 120000);
  const max_retries = readInteger(form.max_retries, "Max retries", 0, 10);
  const retry_backoff_ms = readInteger(form.retry_backoff_ms, "Retry backoff", 0, 30000);
  const max_position_size_usd = readInteger(form.max_position_size_usd, "Max position", 1, 10000000);
  const leverage_cap = readInteger(form.leverage_cap, "Leverage cap", 1, 20);
  const max_allocation_usd = readInteger(form.max_allocation_usd, "Max allocation", 1, 10000000);
  const per_trade_notional_cap_usd = readInteger(
    form.per_trade_notional_cap_usd,
    "Per-trade cap",
    1,
    10000000
  );
  const max_leverage = readInteger(form.max_leverage, "Copy max leverage", 1, 20);
  const max_slippage_bps = readInteger(form.max_slippage_bps, "Max slippage", 1, 5000);
  const symbol_allowlist = parseSymbols(form.symbol_allowlist);
  const symbol_denylist = parseSymbols(form.symbol_denylist);

  if (!symbol_allowlist.length) {
    throw new Error("Symbol allowlist must include at least one market.");
  }
  if (per_trade_notional_cap_usd > max_allocation_usd) {
    throw new Error("Per-trade cap must be less than or equal to max allocation.");
  }
  if (max_leverage > leverage_cap) {
    throw new Error("Copy max leverage must be less than or equal to leverage cap.");
  }

  const connectedWallet = normalizeOptionalWallet(connectedWalletAddress);
  if (!connectedWallet) {
    throw new Error("Connected wallet is required.");
  }

  const custody_mode = form.custody_mode;
  const operator_wallet_address = normalizeOptionalWallet(form.operator_wallet_address);
  const user_wallet_form = normalizeOptionalWallet(form.user_wallet_address);
  const user_wallet_address = user_wallet_form ?? connectedWallet;
  const vault_address = normalizeOptionalWallet(form.vault_address);

  if (
    (custody_mode === "operator_wallet" || custody_mode === "dual_mode") &&
    !operator_wallet_address
  ) {
    throw new Error("Operator wallet address is required for operator_wallet/dual_mode.");
  }

  if (custody_mode === "user_wallet" || custody_mode === "dual_mode") {
    if (!user_wallet_address) {
      throw new Error("User wallet address is required for user_wallet/dual_mode.");
    }
    if (user_wallet_address !== connectedWallet) {
      throw new Error("User wallet address must match the connected wallet.");
    }
  }

  const gateway_auth_key = readRequiredString(form.gateway_auth_key, "Gateway auth key");
  if (gateway_auth_key.length < 16 || gateway_auth_key.length > 128 || /\s/.test(gateway_auth_key)) {
    throw new Error("Gateway auth key must be 16-128 chars with no whitespace.");
  }

  const verification_backend = form.verification_backend;
  const verification_fallback_enabled = form.verification_fallback_enabled;
  if (verification_backend === "fallback_only" && !verification_fallback_enabled) {
    throw new Error("Fallback must be enabled when verification backend is fallback_only.");
  }

  const verification_eigencloud_timeout_ms = readInteger(
    form.verification_eigencloud_timeout_ms,
    "Verification timeout",
    1,
    120000
  );

  const verification_fallback_chain_path = optionalString(form.verification_fallback_chain_path);
  if (verification_fallback_chain_path && /[\r\n]/.test(verification_fallback_chain_path)) {
    throw new Error("Fallback chain path must not include newlines.");
  }

  if (!form.accept_terms) {
    throw new Error("Risk acknowledgement is required.");
  }

  return {
    profile_name,
    hyperliquid_network: form.hyperliquid_network,
    paper_live_policy: form.paper_live_policy,
    hyperliquid_api_base_url: optionalString(form.hyperliquid_api_base_url),
    hyperliquid_ws_url: optionalString(form.hyperliquid_ws_url),
    request_timeout_ms,
    max_retries,
    retry_backoff_ms,
    max_position_size_usd,
    leverage_cap,
    max_allocation_usd,
    per_trade_notional_cap_usd,
    max_leverage,
    max_slippage_bps,
    symbol_allowlist,
    symbol_denylist,
    custody_mode,
    operator_wallet_address,
    user_wallet_address,
    vault_address,
    information_sharing_scope: form.information_sharing_scope,
    kill_switch_enabled: form.kill_switch_enabled,
    kill_switch_behavior: form.kill_switch_behavior,
    enable_memory: form.enable_memory,
    gateway_auth_key,
    eigencloud_auth_key: optionalString(form.eigencloud_auth_key),
    verification_backend,
    verification_eigencloud_endpoint: optionalString(form.verification_eigencloud_endpoint),
    verification_eigencloud_auth_scheme: form.verification_eigencloud_auth_scheme,
    verification_eigencloud_timeout_ms,
    verification_fallback_enabled,
    verification_fallback_signing_key_id: optionalString(form.verification_fallback_signing_key_id),
    verification_fallback_chain_path,
    verification_fallback_require_signed_receipts: form.verification_fallback_require_signed_receipts,
    accept_terms: form.accept_terms
  };
}

export function syncUserWalletForCustody(
  form: FrontdoorFormState,
  connectedWalletAddress: string
): FrontdoorFormState {
  const connected = normalizeOptionalWallet(connectedWalletAddress);
  if (!connected) {
    return form;
  }

  if (form.custody_mode === "user_wallet" || form.custody_mode === "dual_mode") {
    return {
      ...form,
      user_wallet_address: connected
    };
  }

  return form;
}

function parseSymbols(value: string): string[] {
  return String(value)
    .split(",")
    .map((item) => item.trim().toUpperCase())
    .filter((item) => item.length > 0);
}

function normalizeOptionalWallet(value: string | null | undefined): string | null {
  const candidate = optionalString(value ?? "");
  if (!candidate) {
    return null;
  }
  const lower = candidate.toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(lower)) {
    throw new Error("Wallet addresses must be 0x-prefixed 40-hex values.");
  }
  return lower;
}

function readInteger(value: string, label: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} must be a valid number.`);
  }
  const rounded = Math.floor(parsed);
  if (rounded < min || rounded > max) {
    throw new Error(`${label} must be between ${min} and ${max}.`);
  }
  return rounded;
}

function optionalString(value: string | null | undefined): string | null {
  const normalized = String(value ?? "").trim();
  return normalized.length ? normalized : null;
}

function readRequiredString(value: string, label: string): string {
  const normalized = optionalString(value);
  if (!normalized) {
    throw new Error(`${label} is required.`);
  }
  return normalized;
}
