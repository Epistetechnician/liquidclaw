//! Hyperliquid paper-execution tool surface.

use std::collections::BTreeMap;
use std::str::FromStr;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};

use crate::context::JobContext;
use crate::tools::tool::{Tool, ToolError, ToolOutput};

/// Tool for deterministic Hyperliquid paper execution simulation.
#[derive(Debug, Default)]
pub struct HyperliquidExecuteTool;

pub const HYPERLIQUID_EXECUTE_TOOL_NAME: &str = "hyperliquid_execute";
const DEFAULT_TRADING_ENDPOINT: &str = "https://api.hyperliquid-testnet.xyz";
const TRADING_ENDPOINT_HOST_ALLOWLIST: &[&str] =
    &["api.hyperliquid.xyz", "api.hyperliquid-testnet.xyz"];
const VERIFICATION_ENDPOINT_HOST_ALLOWLIST: &[&str] = &[
    "verify.eigencloud.xyz",
    "verify.eigencloud.example",
    "localhost",
    "127.0.0.1",
];

impl HyperliquidExecuteTool {
    pub fn new() -> Self {
        Self
    }
}

#[derive(Debug, Clone, Deserialize)]
struct HyperliquidExecuteParams {
    intent_id: String,
    symbol: String,
    side: String,
    notional: String,
    price_ref: String,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    paper_live_policy: Option<String>,
    #[serde(default)]
    live_policy_gate: Option<bool>,
    #[serde(default)]
    trading_endpoint: Option<String>,
    #[serde(default)]
    verification_endpoint: Option<String>,
    #[serde(default)]
    market_context_hash: Option<String>,
    #[serde(default)]
    risk_limits: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ExecutionMode {
    Paper,
    Live,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PaperLivePolicy {
    PaperOnly,
    PaperFirst,
    LiveAllowed,
}

impl PaperLivePolicy {
    fn parse(raw: Option<&str>) -> Result<Self, ToolError> {
        match raw
            .unwrap_or("paper_first")
            .trim()
            .to_ascii_lowercase()
            .replace('-', "_")
            .as_str()
        {
            "paper" | "paper_only" => Ok(Self::PaperOnly),
            "paper_first" => Ok(Self::PaperFirst),
            "live" | "live_allowed" => Ok(Self::LiveAllowed),
            other => Err(ToolError::InvalidParameters(format!(
                "invalid paper_live_policy '{}': expected 'paper_only', 'paper_first', or 'live_allowed'",
                other
            ))),
        }
    }

    fn allows_live(self) -> bool {
        matches!(self, Self::LiveAllowed)
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::PaperOnly => "paper_only",
            Self::PaperFirst => "paper_first",
            Self::LiveAllowed => "live_allowed",
        }
    }
}

impl ExecutionMode {
    fn parse(raw: Option<&str>) -> Result<Self, ToolError> {
        match raw.unwrap_or("paper").trim().to_ascii_lowercase().as_str() {
            "paper" => Ok(Self::Paper),
            "live" => Ok(Self::Live),
            other => Err(ToolError::InvalidParameters(format!(
                "invalid mode '{}': expected 'paper' or 'live'",
                other
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ExecutionSide {
    Buy,
    Sell,
}

impl ExecutionSide {
    fn parse(raw: &str) -> Result<Self, ToolError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "buy" => Ok(Self::Buy),
            "sell" => Ok(Self::Sell),
            other => Err(ToolError::InvalidParameters(format!(
                "invalid side '{}': expected 'buy' or 'sell'",
                other
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct SimulatedFill {
    quantity: String,
    price: String,
}

#[derive(Debug, Clone, Serialize)]
struct ExecutionReceipt {
    receipt_id: String,
    intent_id: String,
    intent_hash: String,
    mode: ExecutionMode,
    symbol: String,
    side: ExecutionSide,
    notional: String,
    price_ref: String,
    simulated_fills: Vec<SimulatedFill>,
    decision_hash: String,
    receipt_hash: String,
    created_at: String,
}

#[derive(Debug, Serialize)]
struct IntentSeed<'a> {
    intent_id: &'a str,
    symbol: &'a str,
    market_context_hash: Option<&'a str>,
    risk_limits: &'a BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Serialize)]
struct DecisionSeed<'a> {
    intent_id: &'a str,
    mode: ExecutionMode,
    symbol: &'a str,
    side: ExecutionSide,
    notional: &'a str,
    price_ref: &'a str,
    market_context_hash: Option<&'a str>,
    risk_limits: &'a BTreeMap<String, serde_json::Value>,
    simulated_fills: &'a [SimulatedFill],
}

#[derive(Debug, Serialize)]
struct ReceiptHashSeed<'a> {
    receipt_id: &'a str,
    intent_id: &'a str,
    intent_hash: &'a str,
    mode: ExecutionMode,
    symbol: &'a str,
    side: ExecutionSide,
    notional: &'a str,
    price_ref: &'a str,
    simulated_fills: &'a [SimulatedFill],
    decision_hash: &'a str,
}

fn parse_decimal(name: &str, value: &str) -> Result<Decimal, ToolError> {
    Decimal::from_str(value)
        .map_err(|e| ToolError::InvalidParameters(format!("invalid {} '{}': {}", name, value, e)))
}

fn parse_symbol(raw: &str) -> Result<String, ToolError> {
    let normalized = raw.trim().to_ascii_uppercase();
    if normalized.is_empty() {
        return Err(ToolError::InvalidParameters(
            "symbol cannot be empty".to_string(),
        ));
    }
    if !normalized
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(ToolError::InvalidParameters(format!(
            "invalid symbol '{}': only [A-Z0-9_-] are allowed",
            raw
        )));
    }
    Ok(normalized)
}

fn policy_from_ctx_metadata(ctx: &JobContext) -> Option<&str> {
    ctx.metadata
        .get("hyperliquid_runtime")
        .and_then(|runtime| runtime.get("paper_live_policy"))
        .and_then(|value| value.as_str())
        .or_else(|| {
            ctx.metadata
                .get("paper_live_policy")
                .and_then(|value| value.as_str())
        })
}

fn endpoint_host_matches(host: &str, allowlist_entry: &str) -> bool {
    let host = host.trim().to_ascii_lowercase();
    let entry = allowlist_entry.trim().to_ascii_lowercase();
    if host.is_empty() || entry.is_empty() {
        return false;
    }

    if let Some(suffix) = entry.strip_prefix("*.") {
        if suffix.is_empty() || host == suffix {
            return false;
        }
        host.ends_with(&format!(".{suffix}"))
    } else {
        host == entry
    }
}

fn endpoint_host_allowlisted(host: &str, host_allowlist: &[&str]) -> bool {
    host_allowlist
        .iter()
        .any(|entry| endpoint_host_matches(host, entry))
}

fn validate_external_endpoint(
    endpoint_url: &str,
    host_allowlist: &[&str],
    scheme_allowlist: &[&str],
) -> Result<(), String> {
    let parsed = url::Url::parse(endpoint_url).map_err(|e| format!("URL parse failed: {e}"))?;

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URL contains userinfo (@), which is not allowed".to_string());
    }

    let scheme = parsed.scheme().to_ascii_lowercase();
    let scheme_allowed = scheme_allowlist
        .iter()
        .any(|allowed| scheme.eq_ignore_ascii_case(allowed));
    if !scheme_allowed {
        return Err(format!(
            "scheme '{}' is not allowed (allowed: {})",
            scheme,
            scheme_allowlist.join(", ")
        ));
    }

    let host = parsed
        .host_str()
        .ok_or_else(|| "URL is missing host".to_string())?
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    if !endpoint_host_allowlisted(&host, host_allowlist) {
        return Err(format!(
            "host '{}' is not allowlisted (allowed: {})",
            host,
            host_allowlist.join(", ")
        ));
    }

    Ok(())
}

fn deterministic_fills(
    side: ExecutionSide,
    notional: Decimal,
    price_ref: Decimal,
) -> Result<Vec<SimulatedFill>, ToolError> {
    if notional <= Decimal::ZERO {
        return Err(ToolError::InvalidParameters(
            "notional must be greater than zero".to_string(),
        ));
    }
    if price_ref <= Decimal::ZERO {
        return Err(ToolError::InvalidParameters(
            "price_ref must be greater than zero".to_string(),
        ));
    }

    let quantity = (notional / price_ref).round_dp(8);
    let quantity_a = (quantity * dec!(0.6)).round_dp(8);
    let quantity_b = (quantity - quantity_a).round_dp(8);

    let up_slippage = dec!(1.0005);
    let down_slippage = dec!(0.9995);
    let (price_a, price_b) = match side {
        ExecutionSide::Buy => (price_ref * up_slippage, price_ref * dec!(1.0010)),
        ExecutionSide::Sell => (price_ref * down_slippage, price_ref * dec!(0.9990)),
    };

    Ok(vec![
        SimulatedFill {
            quantity: quantity_a.normalize().to_string(),
            price: price_a.round_dp(8).normalize().to_string(),
        },
        SimulatedFill {
            quantity: quantity_b.normalize().to_string(),
            price: price_b.round_dp(8).normalize().to_string(),
        },
    ])
}

fn decision_hash(seed: &DecisionSeed<'_>) -> Result<String, ToolError> {
    let payload = serde_json::to_vec(seed).map_err(|e| {
        ToolError::ExecutionFailed(format!("failed to serialize decision seed: {}", e))
    })?;
    Ok(blake3::hash(&payload).to_hex().to_string())
}

fn intent_hash(seed: &IntentSeed<'_>) -> Result<String, ToolError> {
    let payload = serde_json::to_vec(seed).map_err(|e| {
        ToolError::ExecutionFailed(format!("failed to serialize intent seed: {}", e))
    })?;
    Ok(blake3::hash(&payload).to_hex().to_string())
}

fn receipt_hash(seed: &ReceiptHashSeed<'_>) -> Result<String, ToolError> {
    let payload = serde_json::to_vec(seed).map_err(|e| {
        ToolError::ExecutionFailed(format!("failed to serialize receipt hash seed: {}", e))
    })?;
    Ok(blake3::hash(&payload).to_hex().to_string())
}

#[async_trait]
impl Tool for HyperliquidExecuteTool {
    fn name(&self) -> &str {
        HYPERLIQUID_EXECUTE_TOOL_NAME
    }

    fn description(&self) -> &str {
        "Simulates a deterministic Hyperliquid execution and returns an immutable receipt."
    }

    fn parameters_schema(&self) -> serde_json::Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "intent_id": {
                    "type": "string",
                    "description": "Intent identifier from upstream intent ingestion."
                },
                "mode": {
                    "type": "string",
                    "enum": ["paper", "live"],
                    "description": "Execution mode. Defaults to paper."
                },
                "paper_live_policy": {
                    "type": "string",
                    "enum": ["paper_only", "paper_first", "live_allowed"],
                    "description": "Policy gate for live execution. Defaults to paper_first."
                },
                "live_policy_gate": {
                    "type": "boolean",
                    "description": "Explicit live execution acknowledgement. Required when mode=live."
                },
                "trading_endpoint": {
                    "type": "string",
                    "description": "Trading API endpoint to validate against allowlist."
                },
                "verification_endpoint": {
                    "type": "string",
                    "description": "Verification API endpoint to validate against allowlist."
                },
                "symbol": {
                    "type": "string",
                    "description": "Hyperliquid symbol (for example BTC-USD)."
                },
                "side": {
                    "type": "string",
                    "enum": ["buy", "sell"],
                    "description": "Execution side."
                },
                "notional": {
                    "type": "string",
                    "description": "Notional value as decimal string."
                },
                "price_ref": {
                    "type": "string",
                    "description": "Reference price as decimal string."
                },
                "market_context_hash": {
                    "type": "string",
                    "description": "Optional market-context digest used by decisioning."
                },
                "risk_limits": {
                    "type": "object",
                    "description": "Optional normalized risk-limit envelope."
                }
            },
            "required": ["intent_id", "symbol", "side", "notional", "price_ref"]
        })
    }

    async fn execute(
        &self,
        params: serde_json::Value,
        ctx: &JobContext,
    ) -> Result<ToolOutput, ToolError> {
        let start = std::time::Instant::now();

        let parsed: HyperliquidExecuteParams = serde_json::from_value(params).map_err(|e| {
            ToolError::InvalidParameters(format!("invalid hyperliquid_execute parameters: {}", e))
        })?;

        if parsed.intent_id.trim().is_empty() {
            return Err(ToolError::InvalidParameters(
                "intent_id cannot be empty".to_string(),
            ));
        }

        let mode = ExecutionMode::parse(parsed.mode.as_deref())?;
        let policy = PaperLivePolicy::parse(
            parsed
                .paper_live_policy
                .as_deref()
                .or_else(|| policy_from_ctx_metadata(ctx)),
        )?;

        let trading_endpoint = parsed
            .trading_endpoint
            .as_deref()
            .unwrap_or(DEFAULT_TRADING_ENDPOINT);
        validate_external_endpoint(
            trading_endpoint,
            TRADING_ENDPOINT_HOST_ALLOWLIST,
            &["https"],
        )
        .map_err(|reason| {
            ToolError::NotAuthorized(format!(
                "trading endpoint '{}' blocked by allowlist: {}",
                trading_endpoint, reason
            ))
        })?;

        if let Some(verification_endpoint) = parsed.verification_endpoint.as_deref() {
            validate_external_endpoint(
                verification_endpoint,
                VERIFICATION_ENDPOINT_HOST_ALLOWLIST,
                &["https"],
            )
            .map_err(|reason| {
                ToolError::NotAuthorized(format!(
                    "verification endpoint '{}' blocked by allowlist: {}",
                    verification_endpoint, reason
                ))
            })?;
        }

        if mode == ExecutionMode::Live && !policy.allows_live() {
            return Err(ToolError::NotAuthorized(format!(
                "live execution blocked by policy '{}'; requires 'live_allowed'",
                policy.as_str()
            )));
        }
        if mode == ExecutionMode::Live && !parsed.live_policy_gate.unwrap_or(false) {
            return Err(ToolError::NotAuthorized(
                "live execution blocked: explicit live_policy_gate=true is required".to_string(),
            ));
        }

        let symbol = parse_symbol(&parsed.symbol)?;
        let side = ExecutionSide::parse(&parsed.side)?;
        let notional = parse_decimal("notional", &parsed.notional)?;
        let price_ref = parse_decimal("price_ref", &parsed.price_ref)?;

        let fills = deterministic_fills(side, notional, price_ref)?;
        let intent_seed = IntentSeed {
            intent_id: parsed.intent_id.as_str(),
            symbol: symbol.as_str(),
            market_context_hash: parsed.market_context_hash.as_deref(),
            risk_limits: &parsed.risk_limits,
        };
        let intent_digest = intent_hash(&intent_seed)?;
        let seed = DecisionSeed {
            intent_id: parsed.intent_id.as_str(),
            mode,
            symbol: symbol.as_str(),
            side,
            notional: parsed.notional.as_str(),
            price_ref: parsed.price_ref.as_str(),
            market_context_hash: parsed.market_context_hash.as_deref(),
            risk_limits: &parsed.risk_limits,
            simulated_fills: &fills,
        };
        let digest = decision_hash(&seed)?;
        let receipt_id = format!("rcpt_{}", &digest[..24]);
        let notional_value = notional.normalize().to_string();
        let price_ref_value = price_ref.normalize().to_string();

        let created_at = Utc::now().to_rfc3339();
        let hash_seed = ReceiptHashSeed {
            receipt_id: receipt_id.as_str(),
            intent_id: parsed.intent_id.as_str(),
            intent_hash: intent_digest.as_str(),
            mode,
            symbol: symbol.as_str(),
            side,
            notional: notional_value.as_str(),
            price_ref: price_ref_value.as_str(),
            simulated_fills: &fills,
            decision_hash: digest.as_str(),
        };
        let receipt_digest = receipt_hash(&hash_seed)?;

        let receipt = ExecutionReceipt {
            receipt_id,
            intent_id: parsed.intent_id,
            intent_hash: intent_digest,
            mode,
            symbol,
            side,
            notional: notional_value,
            price_ref: price_ref_value,
            simulated_fills: fills,
            decision_hash: digest,
            receipt_hash: receipt_digest,
            created_at,
        };

        let result = serde_json::to_value(receipt)
            .map_err(|e| ToolError::ExecutionFailed(format!("failed to encode receipt: {}", e)))?;
        Ok(ToolOutput::success(result, start.elapsed()))
    }

    fn requires_sanitization(&self) -> bool {
        false
    }

    fn requires_approval_for(&self, params: &serde_json::Value) -> bool {
        params
            .get("mode")
            .and_then(|v| v.as_str())
            .map(|m| m.eq_ignore_ascii_case("live"))
            .unwrap_or(false)
    }

    fn execution_timeout(&self) -> Duration {
        Duration::from_secs(15)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn tool_returns_deterministic_decision_hash() {
        let tool = HyperliquidExecuteTool::new();
        let ctx = JobContext::default();
        let params = serde_json::json!({
            "intent_id": "intent_123",
            "symbol": "BTC-USD",
            "side": "buy",
            "notional": "1000",
            "price_ref": "50000",
            "risk_limits": {
                "max_notional": "1200"
            }
        });

        let first = tool.execute(params.clone(), &ctx).await.unwrap();
        let second = tool.execute(params, &ctx).await.unwrap();

        let first_hash = first
            .result
            .get("decision_hash")
            .and_then(|v| v.as_str())
            .unwrap();
        let second_hash = second
            .result
            .get("decision_hash")
            .and_then(|v| v.as_str())
            .unwrap();

        assert_eq!(first_hash, second_hash);
        let first_receipt_hash = first
            .result
            .get("receipt_hash")
            .and_then(|v| v.as_str())
            .unwrap();
        let second_receipt_hash = second
            .result
            .get("receipt_hash")
            .and_then(|v| v.as_str())
            .unwrap();
        assert_eq!(first_receipt_hash, second_receipt_hash);
    }

    #[tokio::test]
    async fn live_mode_requires_approval_override() {
        let tool = HyperliquidExecuteTool::new();
        assert!(tool.requires_approval_for(&serde_json::json!({ "mode": "live" })));
        assert!(!tool.requires_approval_for(&serde_json::json!({ "mode": "paper" })));
    }

    #[tokio::test]
    async fn live_mode_blocked_without_live_allowed_policy() {
        let tool = HyperliquidExecuteTool::new();
        let ctx = JobContext::default();
        let err = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_live_blocked",
                    "mode": "live",
                    "live_policy_gate": true,
                    "symbol": "BTC-USD",
                    "side": "buy",
                    "notional": "100",
                    "price_ref": "50000"
                }),
                &ctx,
            )
            .await
            .unwrap_err();

        assert!(matches!(err, ToolError::NotAuthorized(_)));
        assert!(err.to_string().contains("live execution blocked by policy"));
    }

    #[tokio::test]
    async fn live_mode_requires_explicit_policy_gate_flag() {
        let tool = HyperliquidExecuteTool::new();
        let ctx = JobContext {
            metadata: serde_json::json!({
                "hyperliquid_runtime": {
                    "paper_live_policy": "live_allowed"
                }
            }),
            ..JobContext::default()
        };
        let err = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_live_gate",
                    "mode": "live",
                    "symbol": "BTC-USD",
                    "side": "buy",
                    "notional": "100",
                    "price_ref": "50000"
                }),
                &ctx,
            )
            .await
            .unwrap_err();

        assert!(matches!(err, ToolError::NotAuthorized(_)));
        assert!(err.to_string().contains("live_policy_gate=true"));
    }

    #[tokio::test]
    async fn live_mode_allowed_with_live_policy_and_gate() {
        let tool = HyperliquidExecuteTool::new();
        let output = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_live_allowed",
                    "mode": "live",
                    "paper_live_policy": "live_allowed",
                    "live_policy_gate": true,
                    "symbol": "BTC-USD",
                    "side": "buy",
                    "notional": "100",
                    "price_ref": "50000",
                    "trading_endpoint": "https://api.hyperliquid.xyz"
                }),
                &JobContext::default(),
            )
            .await
            .unwrap();

        assert_eq!(output.result["mode"], "live");
    }

    #[tokio::test]
    async fn blocks_non_allowlisted_trading_endpoint() {
        let tool = HyperliquidExecuteTool::new();
        let err = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_bad_endpoint",
                    "symbol": "BTC-USD",
                    "side": "buy",
                    "notional": "100",
                    "price_ref": "50000",
                    "trading_endpoint": "https://evil.example"
                }),
                &JobContext::default(),
            )
            .await
            .unwrap_err();

        assert!(matches!(err, ToolError::NotAuthorized(_)));
        assert!(err.to_string().contains("trading endpoint"));
    }

    #[tokio::test]
    async fn blocks_non_allowlisted_verification_endpoint() {
        let tool = HyperliquidExecuteTool::new();
        let err = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_bad_verify_endpoint",
                    "symbol": "BTC-USD",
                    "side": "buy",
                    "notional": "100",
                    "price_ref": "50000",
                    "verification_endpoint": "https://evil.example"
                }),
                &JobContext::default(),
            )
            .await
            .unwrap_err();

        assert!(matches!(err, ToolError::NotAuthorized(_)));
        assert!(err.to_string().contains("verification endpoint"));
    }

    #[tokio::test]
    async fn tool_normalizes_symbol_and_includes_intent_hash() {
        let tool = HyperliquidExecuteTool::new();
        let ctx = JobContext::default();
        let output = tool
            .execute(
                serde_json::json!({
                    "intent_id": "intent_abc",
                    "symbol": " eth-usd ",
                    "side": "sell",
                    "notional": "200",
                    "price_ref": "2500"
                }),
                &ctx,
            )
            .await
            .unwrap();

        assert_eq!(output.result["symbol"], "ETH-USD");
        assert!(output.result["intent_hash"].as_str().is_some());
        assert!(output.result["receipt_hash"].as_str().is_some());
    }
}
