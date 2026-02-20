export type BootstrapResponse = {
  enabled: boolean;
  require_privy: boolean;
  privy_app_id?: string | null;
  privy_client_id?: string | null;
  poll_interval_ms: number;
  mandatory_steps: string[];
};

export type ChallengeResponse = {
  session_id: string;
  wallet_address: string;
  message: string;
  expires_at: string;
  version: number;
};

export type SessionResponse = {
  session_id: string;
  wallet_address: string;
  privy_user_id?: string | null;
  version: number;
  status: "awaiting_signature" | "provisioning" | "ready" | "failed" | "expired";
  detail: string;
  instance_url?: string | null;
  verify_url?: string | null;
  eigen_app_id?: string | null;
  error?: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  profile_name?: string | null;
};

export type FrontdoorUserConfig = {
  profile_name: string;
  hyperliquid_network: "testnet" | "mainnet";
  paper_live_policy: "paper_only" | "paper_first" | "live_allowed";
  hyperliquid_api_base_url: string | null;
  hyperliquid_ws_url: string | null;
  request_timeout_ms: number;
  max_retries: number;
  retry_backoff_ms: number;
  max_position_size_usd: number;
  leverage_cap: number;
  max_allocation_usd: number;
  per_trade_notional_cap_usd: number;
  max_leverage: number;
  max_slippage_bps: number;
  symbol_allowlist: string[];
  symbol_denylist: string[];
  custody_mode: "operator_wallet" | "user_wallet" | "dual_mode";
  operator_wallet_address: string | null;
  user_wallet_address: string | null;
  vault_address: string | null;
  information_sharing_scope:
    | "signals_only"
    | "signals_and_execution"
    | "full_audit"
    | "none";
  kill_switch_enabled: boolean;
  kill_switch_behavior: "pause_agent" | "cancel_open_orders" | "cancel_and_flatten";
  enable_memory: boolean;
  gateway_auth_key: string;
  eigencloud_auth_key: string | null;
  verification_backend: "eigencloud_primary" | "fallback_only";
  verification_eigencloud_endpoint: string | null;
  verification_eigencloud_auth_scheme: "bearer" | "api_key";
  verification_eigencloud_timeout_ms: number;
  verification_fallback_enabled: boolean;
  verification_fallback_signing_key_id: string | null;
  verification_fallback_chain_path: string | null;
  verification_fallback_require_signed_receipts: boolean;
  accept_terms: boolean;
};

export type VerifyRequest = {
  session_id: string;
  wallet_address: string;
  privy_user_id: string | null;
  privy_identity_token: string | null;
  privy_access_token: string | null;
  message: string;
  signature: string;
  config: FrontdoorUserConfig;
};

export type VerifyResponse = {
  session_id: string;
  status: string;
  detail: string;
};

export type FrontdoorFormState = {
  profile_name: string;
  hyperliquid_network: "testnet" | "mainnet";
  paper_live_policy: "paper_only" | "paper_first" | "live_allowed";
  hyperliquid_api_base_url: string;
  hyperliquid_ws_url: string;
  request_timeout_ms: string;
  max_retries: string;
  retry_backoff_ms: string;
  max_position_size_usd: string;
  leverage_cap: string;
  max_allocation_usd: string;
  per_trade_notional_cap_usd: string;
  max_leverage: string;
  max_slippage_bps: string;
  symbol_allowlist: string;
  symbol_denylist: string;
  custody_mode: "operator_wallet" | "user_wallet" | "dual_mode";
  operator_wallet_address: string;
  user_wallet_address: string;
  vault_address: string;
  information_sharing_scope:
    | "signals_only"
    | "signals_and_execution"
    | "full_audit"
    | "none";
  kill_switch_enabled: boolean;
  kill_switch_behavior: "pause_agent" | "cancel_open_orders" | "cancel_and_flatten";
  enable_memory: boolean;
  gateway_auth_key: string;
  eigencloud_auth_key: string;
  verification_backend: "eigencloud_primary" | "fallback_only";
  verification_eigencloud_endpoint: string;
  verification_eigencloud_auth_scheme: "bearer" | "api_key";
  verification_eigencloud_timeout_ms: string;
  verification_fallback_enabled: boolean;
  verification_fallback_signing_key_id: string;
  verification_fallback_chain_path: string;
  verification_fallback_require_signed_receipts: boolean;
  accept_terms: boolean;
};
