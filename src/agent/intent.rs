//! Typed runtime artifacts for the intent -> execution -> verification pipeline.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Structured strategy payload attached to an intent.
pub type StrategyPayload = BTreeMap<String, serde_json::Value>;

/// Structured risk-limit payload attached to an intent.
pub type RiskLimitsPayload = BTreeMap<String, serde_json::Value>;

/// Canonical intent artifact emitted before execution.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IntentEnvelope {
    pub intent_id: Uuid,
    pub agent_id: String,
    pub user_id: String,
    #[serde(default)]
    pub strategy: StrategyPayload,
    #[serde(default)]
    pub risk_limits: RiskLimitsPayload,
    pub market_context_hash: String,
    pub created_at: DateTime<Utc>,
}

impl IntentEnvelope {
    /// Construct a new intent envelope.
    pub fn new(
        agent_id: impl Into<String>,
        user_id: impl Into<String>,
        strategy: StrategyPayload,
        risk_limits: RiskLimitsPayload,
        market_context_hash: impl Into<String>,
    ) -> Self {
        Self {
            intent_id: Uuid::new_v4(),
            agent_id: agent_id.into(),
            user_id: user_id.into(),
            strategy,
            risk_limits,
            market_context_hash: market_context_hash.into(),
            created_at: Utc::now(),
        }
    }

    /// Deterministic artifact hash based on canonical JSON serialization.
    pub fn hash(&self) -> Result<String, serde_json::Error> {
        deterministic_hash(self)
    }
}

/// Execution mode for a receipt.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    Paper,
    Live,
}

/// Direction of an execution fill.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionSide {
    Buy,
    Sell,
}

/// A simulated fill in paper mode.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SimulatedFill {
    pub quantity: Decimal,
    pub price: Decimal,
}

/// Immutable execution artifact emitted for an accepted intent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExecutionReceipt {
    pub receipt_id: Uuid,
    pub intent_id: Uuid,
    pub mode: ExecutionMode,
    pub symbol: String,
    pub side: ExecutionSide,
    pub notional: Decimal,
    pub price_ref: Decimal,
    #[serde(default)]
    pub simulated_fills: Vec<SimulatedFill>,
    pub decision_hash: String,
    pub created_at: DateTime<Utc>,
}

impl ExecutionReceipt {
    /// Construct a new execution receipt.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        intent_id: Uuid,
        mode: ExecutionMode,
        symbol: impl Into<String>,
        side: ExecutionSide,
        notional: Decimal,
        price_ref: Decimal,
        simulated_fills: Vec<SimulatedFill>,
        decision_hash: impl Into<String>,
    ) -> Self {
        Self {
            receipt_id: Uuid::new_v4(),
            intent_id,
            mode,
            symbol: symbol.into(),
            side,
            notional,
            price_ref,
            simulated_fills,
            decision_hash: decision_hash.into(),
            created_at: Utc::now(),
        }
    }

    /// Deterministic artifact hash based on canonical JSON serialization.
    pub fn hash(&self) -> Result<String, serde_json::Error> {
        deterministic_hash(self)
    }
}

/// Verification backend that produced a record.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VerificationBackend {
    EigencloudPrimary,
    SignedFallback,
}

/// Verification lifecycle state for a receipt.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VerificationStatus {
    Pending,
    Verified,
    Failed,
}

/// Verification artifact linked to an execution receipt.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VerificationRecord {
    pub verification_id: Uuid,
    pub receipt_id: Uuid,
    pub backend: VerificationBackend,
    pub proof_ref: String,
    pub status: VerificationStatus,
    pub verified_at: DateTime<Utc>,
}

impl VerificationRecord {
    /// Construct a new verification record.
    pub fn new(
        receipt_id: Uuid,
        backend: VerificationBackend,
        proof_ref: impl Into<String>,
        status: VerificationStatus,
    ) -> Self {
        Self {
            verification_id: Uuid::new_v4(),
            receipt_id,
            backend,
            proof_ref: proof_ref.into(),
            status,
            verified_at: Utc::now(),
        }
    }

    /// Deterministic artifact hash based on canonical JSON serialization.
    pub fn hash(&self) -> Result<String, serde_json::Error> {
        deterministic_hash(self)
    }
}

/// Canonical artifact hashing used by WS-3 intent pipeline artifacts.
pub fn deterministic_hash<T: Serialize>(value: &T) -> Result<String, serde_json::Error> {
    let bytes = serde_json::to_vec(value)?;
    Ok(blake3::hash(&bytes).to_hex().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal_macros::dec;

    #[test]
    fn deterministic_hash_is_stable() {
        let mut strategy = StrategyPayload::new();
        strategy.insert("name".to_string(), serde_json::json!("mean_reversion"));
        strategy.insert("window".to_string(), serde_json::json!(14));

        let mut risk_limits = RiskLimitsPayload::new();
        risk_limits.insert("max_notional".to_string(), serde_json::json!(1000));

        let intent = IntentEnvelope {
            intent_id: Uuid::nil(),
            agent_id: "agent-1".to_string(),
            user_id: "user-1".to_string(),
            strategy,
            risk_limits,
            market_context_hash: "ctx".to_string(),
            created_at: DateTime::UNIX_EPOCH,
        };

        let h1 = intent.hash().unwrap();
        let h2 = intent.hash().unwrap();
        assert_eq!(h1, h2);
    }

    #[test]
    fn execution_receipt_hash_changes_with_payload() {
        let base = ExecutionReceipt {
            receipt_id: Uuid::nil(),
            intent_id: Uuid::nil(),
            mode: ExecutionMode::Paper,
            symbol: "BTC".to_string(),
            side: ExecutionSide::Buy,
            notional: dec!(100),
            price_ref: dec!(50000),
            simulated_fills: vec![SimulatedFill {
                quantity: dec!(0.002),
                price: dec!(50000),
            }],
            decision_hash: "abc".to_string(),
            created_at: DateTime::UNIX_EPOCH,
        };

        let mut changed = base.clone();
        changed.decision_hash = "def".to_string();

        assert_ne!(base.hash().unwrap(), changed.hash().unwrap());
    }
}
