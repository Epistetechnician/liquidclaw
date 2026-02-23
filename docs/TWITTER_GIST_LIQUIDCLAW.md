# LiquidClaw: Verifiable Hyperliquid Agent Kit

LiquidClaw is a Hyperliquid-first agent runtime that enforces policy-gated execution and writes deterministic audit artifacts (`IntentEnvelope -> ExecutionReceipt -> VerificationRecord`) for every action.

## What We Built

- Hyperliquid-first runtime with paper/live guardrails and signer policy gates.
- Deterministic proof lineage for mirrored execution:
  - `signal_hash -> intent_hash -> execution_receipt_hash -> verification_record_hash -> settlement_hash`
- Wallet attestation and verification job artifacts for replayable audits.
- Frontdoor flow for per-user app provisioning and secure session bootstrap.

## How EigenCompute / EigenCloud Are Used

- EigenCloud is the primary verification backend for execution receipts.
- EigenCompute is used to provision per-user enclave app sessions (`ecloud compute app deploy`) for isolated runtime instances.
- Every verification path preserves signed fallback receipts for resilience when the primary verifier is degraded.

## Why This Matters

- Verifiability: independent replay and audit of strategy actions.
- Security: policy checks and attestation gates before execution.
- Operability: deterministic records for incident response and compliance evidence.

## Tweet Copy (<=280 chars)

Built LiquidClaw: a verifiable Hyperliquid agent kit with deterministic audit lineage for every action. EigenCloud handles primary receipt verification, EigenCompute provisions isolated per-user app sessions, and signed fallback receipts preserve continuity. #Hyperliquid #EigenCloud #DeFi
