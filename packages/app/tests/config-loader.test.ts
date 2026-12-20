/**
 * Tests for loadRawGwenConfig — RFC-011 CJS/ESM interop fix.
 *
 * Covers the three wrapping depths that can arise from jiti + c12:
 *   1. No wrapping     — config IS the object
 *   2. Single wrap     — { default: config }
 *   3. Double wrap     — { default: { __esModule: true, default: config } }
 *      (the real-world case when jiti-register hook is active)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { moduleValueName } from "@gwenjs/kit/module";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTmpDir(): string {
  const dir = join(tmpdir(), `gwen-cfg-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ─── loadRawGwenConfig integration tests ─────────────────────────────────────

describe("loadRawGwenConfig", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("loads a simple export default config and returns modules", async () => {
    // The config lives in a temp folder with no `@gwenjs/kit`: it imports `defineGwenModule` by URL.
    const kit = JSON.stringify(import.meta.resolve("@gwenjs/kit/module"));
    writeFileSync(
      join(tmpDir, "gwen.config.ts"),
      `import { defineGwenModule } from ${kit};\nconst input = defineGwenModule({ meta: { name: "@gwenjs/input" }, setup() {} });\nexport default { modules: [input], engine: { maxEntities: 500 } };`,
      "utf-8",
    );

    const { loadRawGwenConfig } = await import("../src/config-loader.js");
    const { config, configFile } = await loadRawGwenConfig(tmpDir);

    expect(configFile).toContain("gwen.config.ts");
    expect(config.modules?.map(moduleValueName)).toEqual(["@gwenjs/input"]);
    expect(config.engine?.maxEntities).toBe(500);
  });

  it("returns a configFile path", async () => {
    writeFileSync(join(tmpDir, "gwen.config.ts"), `export default {};`, "utf-8");

    const { loadRawGwenConfig } = await import("../src/config-loader.js");
    const { configFile } = await loadRawGwenConfig(tmpDir);

    expect(configFile).toMatch(/gwen\.config\.(ts|js|mjs|cjs)$/);
  });

  it("throws GwenConfigLoadError when no config file exists", async () => {
    const { loadRawGwenConfig, GwenConfigLoadError } = await import("../src/config-loader.js");

    await expect(loadRawGwenConfig(tmpDir)).rejects.toBeInstanceOf(GwenConfigLoadError);
  });

  it("GwenConfigLoadError has a descriptive message", async () => {
    const { loadRawGwenConfig } = await import("../src/config-loader.js");

    try {
      await loadRawGwenConfig(tmpDir);
      expect.fail("should have thrown");
    } catch (err) {
      expect((err as Error).message).toMatch(/gwen\.config/i);
    }
  });

  it("loadRawGwenConfig on an empty directory renders [GWEN] and See (APP:CONFIG_LOAD_FAILED)", async () => {
    const { loadRawGwenConfig, GwenConfigLoadError } = await import("../src/config-loader.js");
    const caught: unknown = await loadRawGwenConfig(tmpDir).catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(GwenConfigLoadError);
    if (!(caught instanceof GwenConfigLoadError)) return;
    expect(caught.message).toBe(
      `[GWEN] No gwen.config.ts (or .js / .mjs / .cjs) found in ${tmpDir}.\n` +
        "See https://gwenjs.github.io/gwen/api/errors#app-config-load-failed (APP:CONFIG_LOAD_FAILED)",
    );
    expect(caught.cause).toBeNull();
  });

  it("cjs config: __esModule named-only fails, exports.default and module.exports load", async () => {
    const { loadRawGwenConfig, GwenConfigLoadError } = await import("../src/config-loader.js");
    const marker = "Object.defineProperty(exports, '__esModule', { value: true });\n";
    const cases: Array<[string, string]> = [
      ["named", `${marker}exports.engine = { maxEntities: 7 };\n`],
      ["wrapped", `${marker}exports.default = { engine: { maxEntities: 7 } };\n`],
      ["plain", "module.exports = { engine: { maxEntities: 7 } };\n"],
    ];
    const seen: Record<string, string> = {};
    for (const [name, source] of cases) {
      const dir = makeTmpDir();
      try {
        writeFileSync(join(dir, "gwen.config.cjs"), source, "utf-8");
        const caught: unknown = await loadRawGwenConfig(dir).then(
          (loaded) => loaded.config.engine?.maxEntities,
          (err: unknown) => err,
        );
        seen[name] =
          caught instanceof GwenConfigLoadError ? caught.code : `loaded ${String(caught)}`;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    expect(seen).toEqual({
      named: "APP:CONFIG_LOAD_FAILED",
      wrapped: "loaded 7",
      plain: "loaded 7",
    });
  });
  it("a config load failure keeps the cause on GwenError", async () => {
    writeFileSync(join(tmpDir, "gwen.config.ts"), "throw new Error('config blew');\n");
    const { loadRawGwenConfig, GwenConfigLoadError } = await import("../src/config-loader.js");
    const bare = new GwenConfigLoadError("m", "/f.ts", undefined);
    expect(Object.hasOwn(bare, "cause")).toBe(false);
    const caught: unknown = await loadRawGwenConfig(tmpDir).catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(GwenConfigLoadError);
    if (!(caught instanceof GwenConfigLoadError)) return;
    expect(caught.code).toBe("APP:CONFIG_LOAD_FAILED");
    expect(caught.cause).toBeInstanceOf(Error);
    if (!(caught.cause instanceof Error)) return;
    expect(caught.cause.message).toContain("config blew");
  });
});
