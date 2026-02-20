import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";

import { parseEnvFile, upsertEnvFile } from "../lib/env-file.mjs";

test("upsertEnvFile writes and updates keys idempotently", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "liquidclaw-sdk-test-"));
  const envFile = path.join(tmp, ".env.ecloud");

  await upsertEnvFile(envFile, {
    FOO: "bar",
    TOKEN: "abc123",
  });

  await upsertEnvFile(envFile, {
    TOKEN: "override",
    URL: "https://verify.eigencloud.xyz/v1",
  });

  const parsed = await parseEnvFile(envFile);

  assert.equal(parsed.FOO, "bar");
  assert.equal(parsed.TOKEN, "override");
  assert.equal(parsed.URL, "https://verify.eigencloud.xyz/v1");
});
