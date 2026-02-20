import { ensureBinary } from "../lib/binary.mjs";

async function main() {
  try {
    await ensureBinary({
      attemptInstall: true,
      quiet: true,
      allowCargoInstall: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[liquidclaw] postinstall binary fetch skipped: ${message}`);
    console.warn(
      "[liquidclaw] runtime binary will be resolved on first execution or via LIQUIDCLAW_BINARY_PATH"
    );
  }
}

main();
