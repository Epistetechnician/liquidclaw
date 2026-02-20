//! Frontdoor orchestration for wallet-authenticated enclave provisioning.
//!
//! This service powers the user-facing "frontdoor" flow:
//! 1) create signing challenge
//! 2) verify signed intent payload
//! 3) provision per-user enclave through a configurable command
//! 4) return redirect URL for the dedicated instance

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use chrono::{DateTime, Utc};
use rand::{Rng, distributions::Alphanumeric};
use tokio::process::Command;
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::channels::web::types::{
    FrontdoorBootstrapResponse, FrontdoorChallengeRequest, FrontdoorChallengeResponse,
    FrontdoorSessionResponse, FrontdoorUserConfig, FrontdoorVerifyRequest, FrontdoorVerifyResponse,
};

#[derive(Debug, Clone)]
pub struct FrontdoorConfig {
    pub require_privy: bool,
    pub privy_app_id: Option<String>,
    pub provision_command: Option<String>,
    pub default_instance_url: Option<String>,
    pub session_ttl_secs: u64,
    pub poll_interval_ms: u64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
struct WalletSessionStore {
    wallets: HashMap<String, WalletSessionRecord>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct WalletSessionRecord {
    version: u64,
    last_instance_url: String,
    last_profile_name: String,
    updated_at: String,
}

#[derive(Debug, Clone)]
enum SessionStatus {
    AwaitingSignature,
    Provisioning,
    Ready,
    Failed,
    Expired,
}

impl SessionStatus {
    fn as_str(&self) -> &'static str {
        match self {
            Self::AwaitingSignature => "awaiting_signature",
            Self::Provisioning => "provisioning",
            Self::Ready => "ready",
            Self::Failed => "failed",
            Self::Expired => "expired",
        }
    }
}

#[derive(Debug, Clone)]
struct ProvisioningSession {
    id: Uuid,
    wallet_address: String,
    privy_user_id: Option<String>,
    chain_id: u64,
    message: String,
    version: u64,
    config: Option<FrontdoorUserConfig>,
    status: SessionStatus,
    detail: String,
    instance_url: Option<String>,
    error: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
}

#[derive(Debug, Default)]
struct FrontdoorState {
    sessions: HashMap<Uuid, ProvisioningSession>,
    wallets: HashMap<String, WalletSessionRecord>,
}

pub struct FrontdoorService {
    config: FrontdoorConfig,
    state: RwLock<FrontdoorState>,
    store_path: PathBuf,
}

impl FrontdoorService {
    pub fn new(config: FrontdoorConfig) -> Arc<Self> {
        let store_path = dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".liquidclaw")
            .join("frontdoor")
            .join("wallet_sessions.json");
        let wallets = load_wallet_store(&store_path).unwrap_or_default().wallets;
        Arc::new(Self {
            config,
            state: RwLock::new(FrontdoorState {
                sessions: HashMap::new(),
                wallets,
            }),
            store_path,
        })
    }

    pub fn bootstrap(&self) -> FrontdoorBootstrapResponse {
        FrontdoorBootstrapResponse {
            enabled: true,
            require_privy: self.config.require_privy,
            privy_app_id: self.config.privy_app_id.clone(),
            poll_interval_ms: self.config.poll_interval_ms,
            mandatory_steps: vec![
                "connect_wallet".to_string(),
                "sign_authorization_message".to_string(),
                "configure_runtime_profile".to_string(),
                "accept_risk_and_terms".to_string(),
            ],
        }
    }

    pub async fn create_challenge(
        &self,
        req: FrontdoorChallengeRequest,
    ) -> Result<FrontdoorChallengeResponse, String> {
        let wallet = normalize_wallet_address(&req.wallet_address)
            .ok_or_else(|| "wallet_address must be a 0x-prefixed 40-hex address".to_string())?;
        if self.config.require_privy && req.privy_user_id.as_deref().unwrap_or("").trim().is_empty()
        {
            return Err("privy_user_id is required".to_string());
        }

        let mut state = self.state.write().await;
        purge_expired_sessions(&mut state);

        let version = state.wallets.get(&wallet).map_or(1, |r| r.version + 1);
        let session_id = Uuid::new_v4();
        let nonce = random_nonce(24);
        let now = Utc::now();
        let expires_at = now + chrono::Duration::seconds(self.config.session_ttl_secs as i64);
        let chain_id = req.chain_id.unwrap_or(1);
        let privy = req.privy_user_id.as_deref().unwrap_or("unlinked");
        let message = format!(
            "LiquidClaw Enclave Authorization\nWallet: {wallet}\nPrivy User: {privy}\nChain ID: {chain_id}\nSession ID: {session_id}\nVersion: v{version}\nNonce: {nonce}\nIssued At: {}\n\nSign this message to authorize provisioning of your dedicated LiquidClaw enclave.",
            now.to_rfc3339()
        );

        let session = ProvisioningSession {
            id: session_id,
            wallet_address: wallet.clone(),
            privy_user_id: req.privy_user_id,
            chain_id,
            message: message.clone(),
            version,
            config: None,
            status: SessionStatus::AwaitingSignature,
            detail: "Waiting for signed authorization.".to_string(),
            instance_url: None,
            error: None,
            created_at: now,
            updated_at: now,
            expires_at,
        };
        state.sessions.insert(session_id, session);

        Ok(FrontdoorChallengeResponse {
            session_id: session_id.to_string(),
            wallet_address: wallet,
            message,
            expires_at: expires_at.to_rfc3339(),
            version,
        })
    }

    pub async fn verify_and_start(
        self: Arc<Self>,
        req: FrontdoorVerifyRequest,
    ) -> Result<FrontdoorVerifyResponse, String> {
        let wallet = normalize_wallet_address(&req.wallet_address)
            .ok_or_else(|| "wallet_address must be a 0x-prefixed 40-hex address".to_string())?;
        if !is_signature_like(&req.signature) {
            return Err("signature must be a 65-byte hex string (0x-prefixed)".to_string());
        }
        validate_user_config(&req.config)?;

        let session_id = Uuid::parse_str(req.session_id.trim())
            .map_err(|_| "session_id must be a valid UUID".to_string())?;

        {
            let mut state = self.state.write().await;
            purge_expired_sessions(&mut state);
            let session = state
                .sessions
                .get_mut(&session_id)
                .ok_or_else(|| "session not found".to_string())?;

            if session.wallet_address != wallet {
                return Err("wallet_address does not match challenge session".to_string());
            }
            if self.config.require_privy {
                let provided = req.privy_user_id.as_deref().unwrap_or("").trim();
                if provided.is_empty() {
                    return Err("privy_user_id is required".to_string());
                }
                let expected = session.privy_user_id.as_deref().unwrap_or("").trim();
                if !expected.is_empty() && expected != provided {
                    return Err("privy_user_id mismatch".to_string());
                }
            }

            if session.expires_at < Utc::now() {
                session.status = SessionStatus::Expired;
                session.updated_at = Utc::now();
                session.detail =
                    "Challenge expired. Request a new signature challenge.".to_string();
                return Err("challenge expired".to_string());
            }

            if !message_matches(&req.message, &session.message) {
                return Err("signed message does not match challenge".to_string());
            }

            session.config = Some(req.config.clone());
            session.status = SessionStatus::Provisioning;
            session.updated_at = Utc::now();
            session.error = None;
            session.detail = "Provisioning dedicated enclave...".to_string();
        }

        let svc = Arc::clone(&self);
        tokio::spawn(async move {
            svc.run_provision(session_id).await;
        });

        Ok(FrontdoorVerifyResponse {
            session_id: session_id.to_string(),
            status: "provisioning".to_string(),
            detail: "Provisioning started".to_string(),
        })
    }

    pub async fn get_session(&self, session_id: Uuid) -> Option<FrontdoorSessionResponse> {
        let mut state = self.state.write().await;
        purge_expired_sessions(&mut state);
        let session = state.sessions.get(&session_id)?;
        Some(FrontdoorSessionResponse {
            session_id: session.id.to_string(),
            wallet_address: session.wallet_address.clone(),
            privy_user_id: session.privy_user_id.clone(),
            version: session.version,
            status: session.status.as_str().to_string(),
            detail: session.detail.clone(),
            instance_url: session.instance_url.clone(),
            error: session.error.clone(),
            created_at: session.created_at.to_rfc3339(),
            updated_at: session.updated_at.to_rfc3339(),
            expires_at: session.expires_at.to_rfc3339(),
            profile_name: session.config.as_ref().map(|c| c.profile_name.clone()),
        })
    }

    async fn run_provision(self: Arc<Self>, session_id: Uuid) {
        let (wallet, privy_user, chain_id, version, cfg, command, default_url) = {
            let state = self.state.read().await;
            let Some(session) = state.sessions.get(&session_id) else {
                return;
            };
            let Some(cfg) = session.config.clone() else {
                return;
            };
            (
                session.wallet_address.clone(),
                session.privy_user_id.clone(),
                session.chain_id,
                session.version,
                cfg,
                self.config.provision_command.clone(),
                self.config.default_instance_url.clone(),
            )
        };

        let result = if let Some(cmd_template) = command {
            execute_provision_command(
                &cmd_template,
                session_id,
                &wallet,
                privy_user.as_deref(),
                chain_id,
                version,
                &cfg,
            )
            .await
        } else if let Some(url) = default_url {
            Ok(url)
        } else {
            Err(
                "No provisioning backend configured (set GATEWAY_FRONTDOOR_PROVISION_COMMAND or GATEWAY_FRONTDOOR_DEFAULT_INSTANCE_URL)"
                    .to_string(),
            )
        };

        let mut state = self.state.write().await;
        let mut wallet_record: Option<WalletSessionRecord> = None;
        {
            let Some(session) = state.sessions.get_mut(&session_id) else {
                return;
            };

            match result {
                Ok(url) => {
                    session.status = SessionStatus::Ready;
                    session.instance_url = Some(url.clone());
                    session.error = None;
                    session.detail = "Enclave is live. Redirect ready.".to_string();
                    session.updated_at = Utc::now();

                    wallet_record = Some(WalletSessionRecord {
                        version: session.version,
                        last_instance_url: url,
                        last_profile_name: cfg.profile_name.clone(),
                        updated_at: Utc::now().to_rfc3339(),
                    });
                }
                Err(err) => {
                    session.status = SessionStatus::Failed;
                    session.detail = "Provisioning failed".to_string();
                    session.error = Some(err);
                    session.updated_at = Utc::now();
                }
            }
        }

        if let Some(record) = wallet_record {
            state.wallets.insert(wallet.clone(), record);
            let store = WalletSessionStore {
                wallets: state.wallets.clone(),
            };
            if let Err(err) = persist_wallet_store(&self.store_path, &store) {
                tracing::warn!("Failed to persist frontdoor wallet session store: {err}");
            }
        }
    }
}

fn execute_instance_url_from_output(stdout: &str) -> Option<String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return None;
    }

    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed)
        && let Some(url) = v
            .get("instance_url")
            .or_else(|| v.get("url"))
            .or_else(|| v.get("gateway_url"))
            .and_then(|x| x.as_str())
    {
        return Some(url.to_string());
    }

    for line in trimmed.lines().rev() {
        let candidate = line.trim();
        if candidate.starts_with("http://") || candidate.starts_with("https://") {
            return Some(candidate.to_string());
        }
    }

    None
}

async fn execute_provision_command(
    template: &str,
    session_id: Uuid,
    wallet: &str,
    privy_user_id: Option<&str>,
    chain_id: u64,
    version: u64,
    config: &FrontdoorUserConfig,
) -> Result<String, String> {
    let config_json =
        serde_json::to_string(config).map_err(|e| format!("config serialization failed: {e}"))?;
    let config_b64 =
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(config_json.as_bytes());

    let mut cmd = template.to_string();
    let replacements = [
        ("{session_id}", session_id.to_string()),
        ("{wallet_address}", wallet.to_string()),
        ("{privy_user_id}", privy_user_id.unwrap_or("").to_string()),
        ("{chain_id}", chain_id.to_string()),
        ("{version}", version.to_string()),
        ("{profile_name}", config.profile_name.clone()),
        ("{config_json}", config_json.clone()),
        ("{config_b64}", config_b64),
    ];
    for (key, val) in replacements {
        cmd = cmd.replace(key, &val);
    }

    let output = Command::new("/bin/sh")
        .arg("-c")
        .arg(cmd)
        .output()
        .await
        .map_err(|e| format!("failed to execute provision command: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "provision command failed with status {}: {}",
            output.status,
            stderr.trim()
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let Some(url) = execute_instance_url_from_output(&stdout) else {
        return Err(
            "provision command succeeded but did not return an instance url in stdout".to_string(),
        );
    };

    Ok(url)
}

fn load_wallet_store(path: &PathBuf) -> Result<WalletSessionStore, String> {
    let data = match std::fs::read(path) {
        Ok(v) => v,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Default::default()),
        Err(err) => return Err(format!("failed reading store: {err}")),
    };
    serde_json::from_slice(&data).map_err(|e| format!("failed parsing store json: {e}"))
}

fn persist_wallet_store(path: &PathBuf, store: &WalletSessionStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("failed creating store dir: {e}"))?;
    }
    let serialized = serde_json::to_vec_pretty(store)
        .map_err(|e| format!("failed serializing store json: {e}"))?;
    std::fs::write(path, serialized).map_err(|e| format!("failed writing store: {e}"))
}

fn purge_expired_sessions(state: &mut FrontdoorState) {
    let now = Utc::now();
    let mut expired_ids = Vec::new();
    for (id, session) in &mut state.sessions {
        if session.expires_at < now
            && matches!(
                session.status,
                SessionStatus::AwaitingSignature | SessionStatus::Provisioning
            )
        {
            session.status = SessionStatus::Expired;
            session.updated_at = now;
            session.detail = "Session expired".to_string();
        }
        if session.expires_at + chrono::Duration::hours(6) < now {
            expired_ids.push(*id);
        }
    }
    for id in expired_ids {
        state.sessions.remove(&id);
    }
}

fn random_nonce(len: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

fn is_signature_like(signature: &str) -> bool {
    let s = signature.trim();
    if !s.starts_with("0x") {
        return false;
    }
    let hex = &s[2..];
    if hex.len() != 130 {
        return false;
    }
    hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn normalize_wallet_address(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if !trimmed.starts_with("0x") || trimmed.len() != 42 {
        return None;
    }
    let hex = &trimmed[2..];
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(trimmed.to_ascii_lowercase())
}

fn message_matches(candidate: &str, expected: &str) -> bool {
    candidate.trim() == expected.trim()
}

fn validate_user_config(config: &FrontdoorUserConfig) -> Result<(), String> {
    if config.profile_name.trim().is_empty() {
        return Err("profile_name is required".to_string());
    }
    if config.profile_name.len() > 64 {
        return Err("profile_name must be <= 64 chars".to_string());
    }

    let network = config.hyperliquid_network.trim().to_ascii_lowercase();
    if network != "testnet" && network != "mainnet" {
        return Err("hyperliquid_network must be testnet or mainnet".to_string());
    }

    let policy = config.paper_live_policy.trim().to_ascii_lowercase();
    if policy != "paper_only" && policy != "paper_first" && policy != "live_allowed" {
        return Err(
            "paper_live_policy must be paper_only, paper_first, or live_allowed".to_string(),
        );
    }

    if config.max_position_size_usd == 0 {
        return Err("max_position_size_usd must be > 0".to_string());
    }
    if config.leverage_cap == 0 || config.leverage_cap > 20 {
        return Err("leverage_cap must be between 1 and 20".to_string());
    }
    if !config.accept_terms {
        return Err("accept_terms must be true".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wallet_normalization_and_validation() {
        let valid = "0x9431Cf5DA0CE60664661341db650763B08286B18";
        let normalized = normalize_wallet_address(valid).expect("valid wallet");
        assert_eq!(normalized, "0x9431cf5da0ce60664661341db650763b08286b18");
        assert!(normalize_wallet_address("0x123").is_none());
        assert!(normalize_wallet_address("9431cf5da0ce60664661341db650763b08286b18").is_none());
    }

    #[test]
    fn signature_shape_validation() {
        let sig = format!("0x{}", "a".repeat(130));
        assert!(is_signature_like(&sig));
        assert!(!is_signature_like("0xabc"));
        assert!(!is_signature_like("abc"));
        assert!(!is_signature_like(&format!("0x{}", "z".repeat(130))));
    }

    #[test]
    fn extract_instance_url_from_command_output() {
        let json = r#"{"instance_url":"https://verify-sepolia.eigencloud.xyz/app/0xabc"}"#;
        assert_eq!(
            execute_instance_url_from_output(json).as_deref(),
            Some("https://verify-sepolia.eigencloud.xyz/app/0xabc")
        );
        let plain = "line1\nhttps://foo.example/path\n";
        assert_eq!(
            execute_instance_url_from_output(plain).as_deref(),
            Some("https://foo.example/path")
        );
    }
}
