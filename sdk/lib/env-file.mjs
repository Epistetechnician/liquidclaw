import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import dotenv from "dotenv";

function escapeRegex(input) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatEnvValue(value) {
  const raw = String(value ?? "");
  if (raw === "") {
    return '""';
  }

  // Safe bare values stay unquoted for readability.
  if (/^[A-Za-z0-9_./:@?&=%+,-]+$/.test(raw)) {
    return raw;
  }

  return JSON.stringify(raw);
}

export async function parseEnvFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return dotenv.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {};
    }
    throw error;
  }
}

export async function upsertEnvFile(filePath, entries, options = {}) {
  const { header = null } = options;

  await fs.mkdir(path.dirname(filePath), { recursive: true });

  let lines = [];
  let existed = true;

  try {
    const raw = await fs.readFile(filePath, "utf8");
    lines = raw.split(/\r?\n/);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
    existed = false;
    lines = [];
  }

  if (!existed && header) {
    for (const line of header.split(/\r?\n/)) {
      lines.push(`# ${line}`);
    }
    lines.push("");
  }

  for (const [key, value] of Object.entries(entries)) {
    if (!key || value === undefined) {
      continue;
    }

    const rendered = `${key}=${formatEnvValue(value)}`;
    const matcher = new RegExp(`^\\s*${escapeRegex(key)}\\s*=`);
    const index = lines.findIndex((line) => matcher.test(line));

    if (index >= 0) {
      lines[index] = rendered;
    } else {
      lines.push(rendered);
    }
  }

  const compacted = lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/g, "");
  await fs.writeFile(filePath, `${compacted}\n`, "utf8");
}

export async function buildCommandEnv({
  cwd = process.cwd(),
  extraEnvFiles = [],
  includeLiquidClawHomeEnv = true,
} = {}) {
  const layered = {};

  const defaultFiles = [path.join(cwd, ".env")];
  if (includeLiquidClawHomeEnv) {
    defaultFiles.push(path.join(os.homedir(), ".liquidclaw", ".env"));
  }

  const allFiles = [...defaultFiles, ...extraEnvFiles.filter(Boolean)];
  for (const filePath of allFiles) {
    Object.assign(layered, await parseEnvFile(filePath));
  }

  // Process env has the highest precedence.
  return { ...layered, ...process.env };
}

export function maskSecret(value, visibleChars = 4) {
  const raw = String(value ?? "");
  if (!raw) {
    return "";
  }
  if (raw.length <= visibleChars) {
    return "*".repeat(raw.length);
  }
  return `${"*".repeat(raw.length - visibleChars)}${raw.slice(-visibleChars)}`;
}
