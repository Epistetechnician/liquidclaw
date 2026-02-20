# Local Verification

Run from repository root:

```bash
cd liquidclaw
./scripts/verify-local.sh
```

The script performs:

1. Toolchain prerequisite checks (`rustup`, Rust `1.92.0`, `rustfmt`, `clippy`, `wasm32-wasip2`, `wasm-tools`)
2. `cargo fetch`
3. `cargo fmt --all --check`
4. `cargo check`
5. `cargo clippy --workspace --all-targets --all-features -- -D warnings`
6. `cargo test --workspace --all-features -- --nocapture`
7. Rebrand sweep for `ironclaw|IronClaw|.ironclaw`

## Eigen Cloud E2E Foundation Verification

Run from repository root:

```bash
cd liquidclaw
./scripts/verify-ecloud-foundation.sh .env.ecloud
```

The script performs:

1. Strict env contract checks for deployment-critical settings (LLM backend, wallet/vault policy, verification backend, fallback chain path).
2. Placeholder guard checks to block accidental deploys with default auth placeholders.
3. `cargo run -- doctor --strict startup`
4. `cargo run -- doctor --strict`
