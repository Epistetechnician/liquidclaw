//! Typed runtime artifacts for the intent -> execution -> verification pipeline.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Runtime contract version for intent/execution/verification artifacts.
pub const INTENT_ARTIFACT_CONTRACT_VERSION: &str = "v1";

/// Hash algorithm used for deterministic artifact digests.
pub const INTENT_ARTIFACT_HASH_ALGORITHM: &str = "blake3";

/// Structured strategy payload attached to an intent.
pub type StrategyPayload = BTreeMap<String, serde_json::Value>;

/// Structured risk-limit payload attached to an intent.
pub type RiskLimitsPayload = BTreeMap<String, serde_json::Value>;

/// Validation failures for intent pipeline artifacts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArtifactValidationError {
    EmptyField(&'static str),
    NilIdentifier(&'static str),
    NonPositiveNumber(&'static str),
    InvalidHash(&'static str),
}

impl std::fmt::Display for ArtifactValidationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EmptyField(name) => write!(f, "{} cannot be empty", name),
            Self::NilIdentifier(name) => write!(f, "{} cannot be nil UUID", name),
            Self::NonPositiveNumber(name) => write!(f, "{} must be greater than zero", name),
            Self::InvalidHash(name) => write!(f, "{} must be a 64-char lowercase hex hash", name),
        }
    }
}

impl std::error::Error for ArtifactValidationError {}

fn validate_hash(field: &'static str, value: &str) -> Result<(), ArtifactValidationError> {
    if value.len() != 64
        || !value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(ArtifactValidationError::InvalidHash(field));
    }
    Ok(())
}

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

    /// Validate required fields for runtime safety checks.
    pub fn validate(&self) -> Result<(), ArtifactValidationError> {
        if self.intent_id.is_nil() {
            return Err(ArtifactValidationError::NilIdentifier("intent_id"));
        }
        if self.agent_id.trim().is_empty() {
            return Err(ArtifactValidationError::EmptyField("agent_id"));
        }
        if self.user_id.trim().is_empty() {
            return Err(ArtifactValidationError::EmptyField("user_id"));
        }
        if self.market_context_hash.trim().is_empty() {
            return Err(ArtifactValidationError::EmptyField("market_context_hash"));
        }
        Ok(())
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

    /// Validate required fields for runtime safety checks.
    pub fn validate(&self) -> Result<(), ArtifactValidationError> {
        if self.receipt_id.is_nil() {
            return Err(ArtifactValidationError::NilIdentifier("receipt_id"));
        }
        if self.intent_id.is_nil() {
            return Err(ArtifactValidationError::NilIdentifier("intent_id"));
        }
        if self.symbol.trim().is_empty() {
            return Err(ArtifactValidationError::EmptyField("symbol"));
        }
        if self.notional <= Decimal::ZERO {
            return Err(ArtifactValidationError::NonPositiveNumber("notional"));
        }
        if self.price_ref <= Decimal::ZERO {
            return Err(ArtifactValidationError::NonPositiveNumber("price_ref"));
        }
        validate_hash("decision_hash", &self.decision_hash)?;
        Ok(())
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

    /// Validate required fields for runtime safety checks.
    pub fn validate(&self) -> Result<(), ArtifactValidationError> {
        if self.verification_id.is_nil() {
            return Err(ArtifactValidationError::NilIdentifier("verification_id"));
        }
        if self.receipt_id.is_nil() {
            return Err(ArtifactValidationError::NilIdentifier("receipt_id"));
        }
        if self.proof_ref.trim().is_empty() {
            return Err(ArtifactValidationError::EmptyField("proof_ref"));
        }
        Ok(())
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

    #[test]
    fn intent_validation_rejects_empty_agent() {
        let mut intent = IntentEnvelope::new(
            "agent",
            "user",
            StrategyPayload::new(),
            RiskLimitsPayload::new(),
            "ctx",
        );
        intent.agent_id = "   ".to_string();
        assert_eq!(
            intent.validate().unwrap_err(),
            ArtifactValidationError::EmptyField("agent_id")
        );
    }

    #[test]
    fn receipt_validation_rejects_invalid_hash() {
        let receipt = ExecutionReceipt {
            receipt_id: Uuid::new_v4(),
            intent_id: Uuid::new_v4(),
            mode: ExecutionMode::Paper,
            symbol: "ETH-USD".to_string(),
            side: ExecutionSide::Buy,
            notional: dec!(10),
            price_ref: dec!(1000),
            simulated_fills: vec![],
            decision_hash: "not-a-hash".to_string(),
            created_at: Utc::now(),
        };
        assert_eq!(
            receipt.validate().unwrap_err(),
            ArtifactValidationError::InvalidHash("decision_hash")
        );
    }

    #[test]
    fn verification_validation_rejects_empty_proof() {
        let verification = VerificationRecord {
            verification_id: Uuid::new_v4(),
            receipt_id: Uuid::new_v4(),
            backend: VerificationBackend::SignedFallback,
            proof_ref: String::new(),
            status: VerificationStatus::Pending,
            verified_at: Utc::now(),
        };
        assert_eq!(
            verification.validate().unwrap_err(),
            ArtifactValidationError::EmptyField("proof_ref")
        );
    }
}
