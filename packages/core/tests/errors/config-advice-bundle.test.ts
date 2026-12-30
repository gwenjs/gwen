/** @file A release game ships no config advice: a `vite build` of the two core modules. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { SharedMemoryManager } from "../../src/bridge/shared-memory";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge";
import { GwenConfigError } from "../../src/engine/config-error";
import { validateEngineConfig } from "../../src/engine/engine-config-validator";
import config from "../../vitest.config.ts";

/** A part of each advice. A `console.warn` that a release keeps holds none of them. */
const ADVICE = [
  "Above 2 000 000 entities, consider chunking your world.",
  "Must be a positive integer",
  "Must be 0 (no limit) or between 1 and 300.",
  "prevents spiral-of-death",
  "Expected an integer >= 0.",
  'Use "debug", "info", "warn" or "error".',
  "Pass objects with a handle(entry) method.",
  "Expected an integer from 1 to ",
  "MiB of shared memory exceeds the",
  "increase MAX_SAB_BYTES",
];

/** A bridge that says it is active. The memory guard throws before any other call. */
class ActiveBridge extends WasmBridgeImpl {
  override isActive(): boolean {
    return true;
  }
}

/** The advice texts that a minified build of the two modules holds. */
async function adviceIn(root: string, dev: "true" | "false"): Promise<string[]> {
  const entry = path.join(root, "game.js");
  const source = (file: string): string =>
    JSON.stringify(fileURLToPath(new URL(`../../src/${file}`, import.meta.url)));
  writeFileSync(
    entry,
    [
      `import { validateEngineConfig } from ${source("engine/engine-config-validator.ts")};`,
      `import { SharedMemoryManager } from ${source("bridge/shared-memory.ts")};`,
      "console.log(validateEngineConfig, SharedMemoryManager.create);",
    ].join("\n"),
  );
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    resolve: { alias: config.resolve?.alias ?? [] },
    define: { __GWEN_DEV__: dev },
    build: { write: false, minify: true, lib: { entry, formats: ["es"], fileName: "game" } },
  });
  const code = (Array.isArray(result) ? result : [result])
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
  // A minifier can keep a text as it is, or escape its quotes.
  return ADVICE.filter(
    (text) => code.includes(text) || code.includes(JSON.stringify(text).slice(1, -1)),
  );
}

/** The hint of the `GwenConfigError` that `run` throws. */
function hintOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenConfigError) return error.hint;
    throw error;
  }
  throw new Error("expected a GwenConfigError");
}

describe("config advice in a bundle", () => {
  it("a release bundle holds no config advice", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-config-advice-"));
    try {
      const release = await adviceIn(root, "false");
      const dev = await adviceIn(root, "true");
      expect({ release, dev }).toEqual({ release: [], dev: ADVICE });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const budget = hintOf(() => validateEngineConfig({ wasmIsolatedBudget: -1 }));
    expect(budget).toBe(__GWEN_DEV__ ? "Expected an integer >= 0." : undefined);
    const memory = hintOf(() => SharedMemoryManager.create(new ActiveBridge(), 8_389_000));
    expect(memory).toBe(
      __GWEN_DEV__
        ? "Requested 256.0 MiB of shared memory exceeds the 256 MiB limit. Reduce maxEntities or increase MAX_SAB_BYTES if you know what you're doing."
        : undefined,
    );
  }, 60_000);
});
