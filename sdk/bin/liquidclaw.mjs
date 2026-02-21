#!/usr/bin/env node

import { createInterface } from "node:readline/promises";
import path from "node:path";
import process from "node:process";

import { ensureBinary, runNative } from "../lib/binary.mjs";
import { bootstrapEigenCloud } from "../lib/eigencloud.mjs";
import { buildCommandEnv, maskSecret } from "../lib/env-file.mjs";

const WRAPPER_VERSION = process.env.npm_package_version || "0.5.1";

function printHelp() {
  console.log(`LiquidClaw npm SDK (${WRAPPER_VERSION})

Usage:
  liquidclaw <native-command> [args...]
  liquidclaw wizard [--env-file <path>] [-- <onboard-args...>]
  liquidclaw bootstrap-eigencloud [options]
  liquidclaw init [options] [-- <onboard-args...>]
  liquidclaw bin-path

SDK commands:
  wizard                 Alias for: liquidclaw onboard
  bootstrap-eigencloud   Generate/update local EigenCloud runtime env file
  init                   Bootstrap EigenCloud env then run onboarding wizard
  bin-path               Print resolved native liquidclaw binary path

Bootstrap options:
  --env-file <path>                Env file to write (default: .env.ecloud)
  --endpoint <url>                 EigenCloud verification endpoint
  --auth-scheme <bearer|api_key|none>
  --auth-token <token>             Token when auth scheme is bearer/api_key
  --gateway-host <host>            Gateway bind host (default: 0.0.0.0)
  --gateway-port <port>            Gateway port (default: 3000)
  --llm-backend <backend>          LLM backend for env bootstrap (default: anthropic)
  --anthropic-api-key <key>        MiniMax API key (Anthropic-compatible)
  --anthropic-base-url <url>       Anthropic-compatible endpoint (default: api.minimax.io/anthropic)
  --anthropic-model <id>           MiniMax model ID (default: MiniMax-M2.5)
  --network <mainnet|testnet>      Hyperliquid runtime network
  --frontdoor-require-privy        Enable Privy requirement in frontdoor
  --frontdoor-privy-app-id <id>    Privy app id for SIWE-auth frontdoor
  --frontdoor-privy-client-id <id> Privy client id for SIWE-auth frontdoor
  --frontdoor-provision-command <cmd>
                                    Provision command for per-user enclaves
  --frontdoor-verify-base-url <url>
                                    Verify app base URL (default: verify-sepolia)
  --dry-run                        Validate and print without writing
  --yes                            Non-interactive mode (requires full flags)
`);
}

function splitOnDoubleDash(args) {
  const idx = args.indexOf("--");
  if (idx < 0) {
    return { head: args, tail: [] };
  }
  return {
    head: args.slice(0, idx),
    tail: args.slice(idx + 1),
  };
}

function parseFlags(args) {
  const flags = {};
  const positionals = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const trimmed = token.slice(2);
    if (!trimmed) {
      continue;
    }

    const eq = trimmed.indexOf("=");
    if (eq >= 0) {
      const key = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1);
      flags[key] = value;
      continue;
    }

    const next = args[i + 1];
    if (next && !next.startsWith("--")) {
      flags[trimmed] = next;
      i += 1;
    } else {
      flags[trimmed] = true;
    }
  }

  return { flags, positionals };
}

function consumeOption(args, optionName) {
  const output = [];
  let value = "";

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === `--${optionName}`) {
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        value = next;
        i += 1;
      } else {
        value = "true";
      }
      continue;
    }

    const prefixed = `--${optionName}=`;
    if (token.startsWith(prefixed)) {
      value = token.slice(prefixed.length);
      continue;
    }

    output.push(token);
  }

  return { output, value };
}

function flagString(flags, key, fallback = "") {
  const value = flags[key];
  if (value === undefined || value === true) {
    return fallback;
  }
  return String(value);
}

function flagBool(flags, key, fallback = false) {
  const value = flags[key];
  if (value === undefined) {
    return fallback;
  }
  if (value === true) {
    return true;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function requireValue(flags, key) {
  const value = flags[key];
  if (value === undefined || value === true || String(value).trim() === "") {
    throw new Error(`Missing required flag: --${key}`);
  }
  return String(value).trim();
}

async function promptInput(prompt, defaultValue = "") {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const suffix = defaultValue ? ` [${defaultValue}]` : "";
  const answer = await rl.question(`${prompt}${suffix}: `);
  rl.close();

  const trimmed = answer.trim();
  if (!trimmed && defaultValue) {
    return defaultValue;
  }
  return trimmed;
}

async function resolveBootstrapConfig(flags, { interactive }) {
  let endpoint = flagString(flags, "endpoint");
  let authScheme = flagString(flags, "auth-scheme", "bearer");
  let authToken = flagString(flags, "auth-token");

  if (interactive && !endpoint) {
    endpoint = await promptInput("EigenCloud endpoint", "https://verify.eigencloud.xyz/v1");
  }

  if (!endpoint) {
    throw new Error("Missing required EigenCloud endpoint. Provide --endpoint");
  }

  if (interactive && !flags["auth-scheme"]) {
    authScheme = await promptInput("EigenCloud auth scheme (bearer/api_key/none)", authScheme);
  }

  if (interactive && authScheme !== "none" && !authToken) {
    authToken = await promptInput("EigenCloud auth token");
  }

  if (authScheme !== "none" && !authToken) {
    throw new Error("Missing required EigenCloud auth token. Provide --auth-token");
  }

  return {
    envFile: flagString(flags, "env-file", ".env.ecloud"),
    endpoint,
    authScheme,
    authToken,
    gatewayHost: flagString(flags, "gateway-host", "0.0.0.0"),
    gatewayPort: flagString(flags, "gateway-port", "3000"),
    llmBackend: flagString(flags, "llm-backend", "anthropic"),
    anthropicApiKey: flagString(flags, "anthropic-api-key"),
    anthropicBaseUrl: flagString(
      flags,
      "anthropic-base-url",
      "https://api.minimax.io/anthropic",
    ),
    anthropicModel: flagString(flags, "anthropic-model", "MiniMax-M2.5"),
    network: flagString(flags, "network", "testnet"),
    frontdoorRequirePrivy: flagBool(flags, "frontdoor-require-privy", false),
    frontdoorPrivyAppId: flagString(flags, "frontdoor-privy-app-id"),
    frontdoorPrivyClientId: flagString(flags, "frontdoor-privy-client-id"),
    frontdoorProvisionCommand: flagString(flags, "frontdoor-provision-command"),
    frontdoorVerifyAppBaseUrl: flagString(flags, "frontdoor-verify-base-url"),
    dryRun: flagBool(flags, "dry-run", false),
  };
}

async function runBootstrap(args) {
  const { head } = splitOnDoubleDash(args);
  const { flags } = parseFlags(head);

  const nonInteractive = flagBool(flags, "yes", false) || process.env.CI === "true";
  const bootstrapConfig = await resolveBootstrapConfig(flags, {
    interactive: !nonInteractive,
  });

  const result = await bootstrapEigenCloud({ cwd: process.cwd(), ...bootstrapConfig });

  const endpoint = requireValue(result.entries, "EIGENCLOUD_ENDPOINT");
  const scheme = requireValue(result.entries, "EIGENCLOUD_AUTH_SCHEME");
  const token = result.entries.EIGENCLOUD_AUTH_TOKEN || "";

  console.log(`EigenCloud bootstrap ${bootstrapConfig.dryRun ? "validated" : "completed"}`);
  console.log(`Env file: ${result.envFile}`);
  console.log(`Endpoint: ${endpoint}`);
  console.log(`Auth scheme: ${scheme}`);
  console.log(`Auth token: ${token ? maskSecret(token) : "(none)"}`);
  console.log(`Gateway: ${result.entries.GATEWAY_HOST}:${result.entries.GATEWAY_PORT}`);

  return 0;
}

async function runWizard(args) {
  const { head, tail } = splitOnDoubleDash(args);
  const consumed = consumeOption(head, "env-file");
  const envFile = consumed.value;
  const passthrough = [...consumed.output, ...tail];
  const cmd = ["onboard", ...passthrough];

  const env = envFile
    ? await buildCommandEnv({
        cwd: process.cwd(),
        extraEnvFiles: [path.resolve(process.cwd(), envFile)],
      })
    : process.env;

  const code = await runNative(cmd, { env, quietInstall: false });
  return code;
}

async function runInit(args) {
  const { head, tail } = splitOnDoubleDash(args);
  const { flags } = parseFlags(head);

  await runBootstrap(head);

  if (flagBool(flags, "skip-onboard", false)) {
    return 0;
  }

  const envFile = flagString(flags, "env-file", ".env.ecloud");
  const env = await buildCommandEnv({
    cwd: process.cwd(),
    extraEnvFiles: [path.resolve(process.cwd(), envFile)],
  });

  const code = await runNative(["onboard", ...tail], { env, quietInstall: false });
  return code;
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    const code = await runNative([], { quietInstall: false });
    process.exit(code);
  }

  const cmd = args[0];
  const rest = args.slice(1);

  if (["help", "--help", "-h"].includes(cmd)) {
    printHelp();
    process.exit(0);
  }

  if (["--version", "-v", "version"].includes(cmd)) {
    console.log(WRAPPER_VERSION);
    process.exit(0);
  }

  if (cmd === "bin-path") {
    const binary = await ensureBinary({ attemptInstall: true, quiet: false });
    console.log(binary);
    process.exit(0);
  }

  if (cmd === "bootstrap-eigencloud") {
    const code = await runBootstrap(rest);
    process.exit(code);
  }

  if (cmd === "wizard") {
    const code = await runWizard(rest);
    process.exit(code);
  }

  if (cmd === "init") {
    const code = await runInit(rest);
    process.exit(code);
  }

  const code = await runNative(args, { quietInstall: false });
  process.exit(code);
}

main().catch((error) => {
  console.error(`liquidclaw sdk error: ${error.message}`);
  process.exit(1);
});
