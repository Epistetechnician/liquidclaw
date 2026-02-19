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
