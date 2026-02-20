import { spawnSync } from "node:child_process";
import { constants as fsConstants, createWriteStream } from "node:fs";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, "..");
const BIN_CACHE_DIR = path.join(PACKAGE_ROOT, ".bin");

const SUPPORTED_TARGETS = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "win32-x64": "x86_64-pc-windows-msvc",
};

function binaryName() {
  return process.platform === "win32" ? "liquidclaw.exe" : "liquidclaw";
}

function nativeBinaryPath() {
  return path.join(BIN_CACHE_DIR, binaryName());
}

function packageVersion() {
  // npm sets this automatically during scripts and package execution.
  return process.env.npm_package_version || "0.5.1";
}

function releaseBaseUrl() {
  return (
    process.env.LIQUIDCLAW_RELEASE_BASE_URL ||
    "https://github.com/halo-labs-xyz/liquidclaw/releases"
  );
}

function targetTriple() {
  const key = `${process.platform}-${process.arch}`;
  const value = SUPPORTED_TARGETS[key];
  if (!value) {
    throw new Error(`Unsupported platform/arch combination: ${key}`);
  }
  return value;
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function isExecutable(filePath) {
  try {
    if (process.platform === "win32") {
      await fs.access(filePath);
      return true;
    }
    await fs.access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function splitPath(rawPath) {
  if (!rawPath) {
    return [];
  }
  return rawPath.split(path.delimiter).filter(Boolean);
}

async function resolveFromPath(name) {
  const dirs = splitPath(process.env.PATH);
  const currentScript = process.argv[1] ? path.resolve(process.argv[1]) : null;

  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (!(await pathExists(candidate))) {
      continue;
    }

    const resolved = await fs.realpath(candidate).catch(() => candidate);

    if (resolved.startsWith(PACKAGE_ROOT)) {
      continue;
    }
    if (currentScript && resolved === currentScript) {
      continue;
    }

    if (await isExecutable(resolved)) {
      return resolved;
    }
  }

  return null;
}

async function downloadToFile(url, destination) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    return false;
  }

  await fs.mkdir(path.dirname(destination), { recursive: true });
  const output = createWriteStream(destination);
  await pipeline(Readable.fromWeb(response.body), output);
  return true;
}

async function findFileRecursive(rootDir, wantedFileName) {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFileRecursive(fullPath, wantedFileName);
      if (nested) {
        return nested;
      }
      continue;
    }

    if (entry.isFile() && entry.name === wantedFileName) {
      return fullPath;
    }
  }

  return null;
}

async function installFromRelease(quiet = false) {
  const version = packageVersion();
  const target = targetTriple();
  const base = releaseBaseUrl();

  const assets = [
    `liquidclaw-${target}.tar.gz`,
    `liquidclaw-${version}-${target}.tar.gz`,
    `liquidclaw-v${version}-${target}.tar.gz`,
  ];

  const urls = [];
  for (const asset of assets) {
    urls.push(`${base}/latest/download/${asset}`);
    urls.push(`${base}/download/v${version}/${asset}`);
    urls.push(`${base}/download/${version}/${asset}`);
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "liquidclaw-sdk-"));
  const archivePath = path.join(tempRoot, "release.tar.gz");
  const extractDir = path.join(tempRoot, "extract");
  await fs.mkdir(extractDir, { recursive: true });

  let downloadedUrl = null;
  for (const url of urls) {
    try {
      const ok = await downloadToFile(url, archivePath);
      if (ok) {
        downloadedUrl = url;
        break;
      }
    } catch {
      // Try next candidate URL.
    }
  }

  if (!downloadedUrl) {
    await fs.rm(tempRoot, { recursive: true, force: true });
    throw new Error("No downloadable release artifact found for this platform");
  }

  const extract = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
    stdio: quiet ? "pipe" : "inherit",
  });

  if (extract.status !== 0) {
    await fs.rm(tempRoot, { recursive: true, force: true });
    throw new Error("Failed to extract release archive with tar");
  }

  const extractedBinary = await findFileRecursive(extractDir, binaryName());
  if (!extractedBinary) {
    await fs.rm(tempRoot, { recursive: true, force: true });
    throw new Error(`Release archive downloaded from ${downloadedUrl} did not contain ${binaryName()}`);
  }

  await fs.mkdir(BIN_CACHE_DIR, { recursive: true });
  await fs.copyFile(extractedBinary, nativeBinaryPath());
  if (process.platform !== "win32") {
    await fs.chmod(nativeBinaryPath(), 0o755);
  }

  await fs.rm(tempRoot, { recursive: true, force: true });
  return nativeBinaryPath();
}

async function installWithCargo(quiet = false) {
  const result = spawnSync("cargo", ["install", "liquidclaw", "--locked"], {
    stdio: quiet ? "pipe" : "inherit",
  });

  if (result.error) {
    return null;
  }

  if (result.status !== 0) {
    return null;
  }

  const cargoBin = path.join(os.homedir(), ".cargo", "bin", binaryName());
  if (await isExecutable(cargoBin)) {
    return cargoBin;
  }

  return null;
}

export async function resolveBinaryPath() {
  const manual = process.env.LIQUIDCLAW_BINARY_PATH;
  if (manual && (await isExecutable(manual))) {
    return manual;
  }

  const cached = nativeBinaryPath();
  if (await isExecutable(cached)) {
    return cached;
  }

  const fromPath = await resolveFromPath(binaryName());
  if (fromPath) {
    return fromPath;
  }

  return null;
}

export async function ensureBinary({
  attemptInstall = true,
  quiet = false,
  allowCargoInstall = true,
} = {}) {
  const existing = await resolveBinaryPath();
  if (existing) {
    return existing;
  }

  if (!attemptInstall) {
    throw new Error("LiquidClaw binary not found");
  }

  let releaseError = null;
  try {
    const fromRelease = await installFromRelease(quiet);
    if (fromRelease) {
      return fromRelease;
    }
  } catch (error) {
    releaseError = error;
  }

  if (allowCargoInstall) {
    const fromCargo = await installWithCargo(quiet);
    if (fromCargo) {
      return fromCargo;
    }
  }

  const finalPath = await resolveBinaryPath();
  if (finalPath) {
    return finalPath;
  }

  const reason = releaseError ? `: ${releaseError.message}` : "";
  throw new Error(
    `Unable to install the LiquidClaw runtime binary${reason}. Set LIQUIDCLAW_BINARY_PATH to an existing binary path.`
  );
}

export async function runNative(args = [], options = {}) {
  const { env = process.env, quietInstall = false } = options;
  const binary = await ensureBinary({ attemptInstall: true, quiet: quietInstall });

  const result = spawnSync(binary, args, {
    stdio: "inherit",
    env,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.signal) {
    return 1;
  }

  return result.status ?? 1;
}
