# Multi-stage Dockerfile for the LiquidClaw agent (cloud deployment).
#
# Build:
#   docker build --platform linux/amd64 -t liquidclaw:latest .
#
# Run:
#   docker run --env-file .env -p 3000:3000 liquidclaw:latest

# Stage 1: Build
FROM rust:1.92-slim-bookworm AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libssl-dev cmake gcc g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy manifests first for layer caching
COPY Cargo.toml Cargo.lock ./

# Copy source and build artifacts
COPY src/ src/
COPY migrations/ migrations/
COPY wit/ wit/
COPY benchmarks/ benchmarks/

RUN cargo build --release --bin liquidclaw

# Stage 2: Runtime
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl libssl3 nodejs npm \
    && npm install -g @layr-labs/ecloud-cli \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/liquidclaw /usr/local/bin/liquidclaw
COPY --from=builder /app/migrations /app/migrations
COPY scripts/provision-user-ecloud.sh /app/scripts/provision-user-ecloud.sh
COPY deploy/ecloud-instance.env /app/deploy/ecloud-instance.env

RUN chmod 755 /app/scripts/provision-user-ecloud.sh \
    && chmod 644 /app/deploy/ecloud-instance.env

# Non-root user
RUN useradd -m -u 1000 -s /bin/bash liquidclaw
USER liquidclaw

EXPOSE 3000

ENV RUST_LOG=liquidclaw=info

ENTRYPOINT ["liquidclaw"]
