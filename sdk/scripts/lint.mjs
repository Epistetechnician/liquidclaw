import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIRS = ["bin", "lib", "scripts", "test"];

async function collectFiles(dir) {
  const full = path.join(ROOT, dir);
  const files = [];

  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }

      const next = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(next);
        continue;
      }

      if (entry.isFile() && entry.name.endsWith(".mjs")) {
        files.push(next);
      }
    }
  }

  await walk(full);
  return files;
}

async function main() {
  let hasFailure = false;

  for (const dir of SCAN_DIRS) {
    const files = await collectFiles(dir);
    for (const file of files) {
      const check = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
      if (check.status !== 0) {
        hasFailure = true;
      }
    }
  }

  if (hasFailure) {
    process.exit(1);
  }

  console.log("lint passed");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
