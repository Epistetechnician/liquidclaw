# LiquidClaw Architecture

This document is the canonical architecture reference for LiquidClaw.

```mermaid
flowchart TB
  subgraph ingress["Ingress Surface"]
    repl["REPL Console"]
    gateway["Web Gateway (HTTP/SSE/WS)"]
    webhook["HTTP Webhook"]
    wasm_channels["WASM Channels (Telegram/Slack/Custom)"]
  end

  subgraph control["LiquidClaw Control Plane"]
    router["Agent Loop + Router"]
    scheduler["Scheduler + Routine Engine"]
    policy["Policy Engine (paper/live, caps, kill switch)"]
  end

  subgraph execution["Execution + Verification Plane"]
    hl_tool["Hyperliquid Tooling"]
    bridge["HyperClaw Bridge Routes<br/>/intents /execute /verify /runs/:id"]
    verifier["EigenCloud Verifier<br/>+ Signed Fallback Chain"]
  end

  subgraph data["State + Knowledge Plane"]
    memory["Workspace Memory + Hybrid Search"]
    db["Database (Postgres/libSQL)"]
    secrets["Secrets Store (encrypted at rest)"]
    artifacts["Artifacts<br/>IntentEnvelope / ExecutionReceipt / VerificationRecord"]
  end

  subgraph isolation["Isolation + Extensibility Plane"]
    registry["Tool Registry"]
    builtin["Built-in Tools"]
    mcp["MCP Servers"]
    wasm_tools["WASM Tools"]
    worker["Sandboxed Worker (Docker + policy controls)"]
  end

  repl --> router
  gateway --> router
  webhook --> router
  wasm_channels --> router

  router --> scheduler
  scheduler --> router
  router --> policy
  router --> registry

  registry --> builtin
  registry --> mcp
  registry --> wasm_tools
  registry --> hl_tool
  policy --> hl_tool
  hl_tool --> bridge
  bridge --> verifier

  router <--> memory
  memory <--> db
  router --> db
  router --> secrets

  hl_tool --> artifacts
  verifier --> artifacts
  db --> artifacts

  router -. isolated workloads .-> worker
  worker -. execution results .-> router

  classDef ingress fill:#ecfeff,stroke:#0e7490,color:#083344,stroke-width:1.5px;
  classDef control fill:#eef2ff,stroke:#3730a3,color:#1e1b4b,stroke-width:1.5px;
  classDef execution fill:#fff7ed,stroke:#c2410c,color:#7c2d12,stroke-width:1.5px;
  classDef data fill:#f0fdf4,stroke:#166534,color:#14532d,stroke-width:1.5px;
  classDef isolation fill:#fefce8,stroke:#a16207,color:#713f12,stroke-width:1.5px;

  class repl,gateway,webhook,wasm_channels ingress;
  class router,scheduler,policy control;
  class hl_tool,bridge,verifier execution;
  class memory,db,secrets,artifacts data;
  class registry,builtin,mcp,wasm_tools,worker isolation;
```

## Component Map

- Ingress: operator and external channel entry points.
- Control Plane: deterministic routing, scheduling, and policy enforcement.
- Execution + Verification: Hyperliquid intent execution and receipt verification.
- State + Knowledge: memory/search, persistence, secrets, and verifiable artifacts.
- Isolation + Extensibility: tool composition and sandbox boundaries.
