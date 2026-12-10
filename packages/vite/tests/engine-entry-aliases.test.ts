/**
 * Test aliases of the six `#gwen/*` entries: the repository alias file resolves them in unit
 * tests, and `engineEntryAliases` (exported by `@gwenjs/vite`) resolves them in a project that
 * never reads that file. Both are built from `ENGINE_ENTRIES`.
 */

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ENGINE_ENTRIES } from "../src/pipeline/canonical.js";
import { fnOf, loadModule } from "./namespace-fn.js";

const fixture = fileURLToPath(new URL("./fixtures/engine-entry-aliases/", import.meta.url));
const vitestBin = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

/** One exported name per row: the unit test imports it from the id and from its target. */
const NAMES: Record<string, string> = {
  "#gwen/core": "useEngine",
  "#gwen/bridge": "defineWasmSurface",
  "#gwen/system": "defineSystem",
  "#gwen/actor": "defineActor",
  "#gwen/scene": "defineScene",
  "#gwen/tween": "easeInCubic",
};

const loadEntry = (): Promise<unknown> =>
  loadModule(() => import(/* @vite-ignore */ ["..", "src", "index.js"].join("/")));

describe("engine entry aliases", () => {
  it("each entry resolves to its target", async () => {
    expect(Object.keys(NAMES).sort()).toEqual(ENGINE_ENTRIES.map((entry) => entry.id).sort());
    for (const entry of ENGINE_ENTRIES) {
      const name = NAMES[entry.id] ?? "";
      const viaId: unknown = await import(/* @vite-ignore */ entry.id).catch((e: unknown) => e);
      const viaTarget: unknown = await import(/* @vite-ignore */ entry.target);
      const expected: unknown = Reflect.get(Object(viaTarget), name);
      expect(typeof expected, `${entry.target} exports ${name}`).toBe("function");
      expect(Reflect.get(Object(viaId), name), `${entry.id} ${name}`).toBe(expected);
    }
  });

  it("exported alias list resolves entries", async () => {
    const engineEntryAliases = fnOf(await loadEntry(), "engineEntryAliases");
    const aliases = engineEntryAliases();
    expect(aliases).toEqual(
      ENGINE_ENTRIES.map((entry) => ({
        find: new RegExp(`^${entry.id}$`),
        replacement: entry.target,
      })),
    );
    expect(engineEntryAliases((target: unknown) => `/src/${String(target)}`)).toEqual(
      ENGINE_ENTRIES.map((entry) => ({
        find: new RegExp(`^${entry.id}$`),
        replacement: `/src/${entry.target}`,
      })),
    );

    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
    );
    const run = spawnSync(
      process.execPath,
      [vitestBin, "run", "--root", fixture, "--config", join(fixture, "vitest.config.ts")],
      { encoding: "utf8", timeout: 120_000, env },
    );
    expect([run.status, run.stdout.includes("1 passed")], run.stdout + run.stderr).toEqual([
      0,
      true,
    ]);
  }, 150_000);
});
