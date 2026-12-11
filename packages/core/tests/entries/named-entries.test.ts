/**
 * The `@gwenjs/core/bootstrap` and `@gwenjs/core/hmr` entries: declared in `exports`, listed
 * in the public API snapshot, loadable, and mapped in `tsconfig.base.json`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const BOOTSTRAP_VALUES = [
  "SceneEnginePlugin",
  "TweenPlugin",
  "WasmBridgeImpl",
  "executeAsync",
  "registerSceneHandles",
  "runScenePreload",
];
const BOOTSTRAP_TYPES = ["TweenPluginOptions"];
const HMR_VALUES = [
  "hotCompareComponent",
  "hotReplaceActor",
  "hotReplaceLayout",
  "hotReplacePlugin",
  "hotReplaceScene",
  "hotReplaceSystem",
];
const HMR_TYPES = ["GwenHotKind", "GwenHotReloadReason", "GwenHotReport"];

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function recordAt(value: unknown, key: string): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const found: unknown = Reflect.get(value, key);
  if (typeof found !== "object" || found === null) return null;
  return Object.fromEntries(Object.entries(found));
}

function exportKeys(): string[] {
  const exportsMap = recordAt(readJson(`${coreDir}package.json`), "exports");
  return exportsMap === null ? [] : Object.keys(exportsMap);
}

function snapshotBlock(subpath: string): { values: unknown; types: unknown } | null {
  const block = recordAt(readJson(`${coreDir}public-api.snap.json`), subpath);
  if (block === null) return null;
  return { values: block.values, types: block.types };
}

/** A variable specifier keeps Vite from failing the whole file on a missing export. */
async function load(specifier: string): Promise<Record<string, unknown> | null> {
  try {
    const loaded: unknown = await import(/* @vite-ignore */ specifier);
    return recordAt({ loaded }, "loaded");
  } catch {
    return null;
  }
}

function sortedKeys(moduleValue: Record<string, unknown> | null): string[] | null {
  return moduleValue === null ? null : Object.keys(moduleValue).sort();
}

describe("named core entries", () => {
  it("core exports ./bootstrap and ./hmr", () => {
    const keys = exportKeys();
    expect(keys).toContain("./bootstrap");
    expect(keys).toContain("./hmr");
    const exportsMap = recordAt(readJson(`${coreDir}package.json`), "exports");
    expect(recordAt(exportsMap, "./bootstrap")).toEqual({
      types: "./dist/bootstrap.d.ts",
      import: "./dist/bootstrap.js",
    });
    expect(recordAt(exportsMap, "./hmr")).toEqual({
      types: "./dist/hmr-entry.d.ts",
      import: "./dist/hmr-entry.js",
    });
  });

  it("the snapshot lists exactly the contract names", () => {
    expect(snapshotBlock("./bootstrap")).toEqual({
      values: BOOTSTRAP_VALUES,
      types: BOOTSTRAP_TYPES,
    });
    expect(snapshotBlock("./hmr")).toEqual({ values: HMR_VALUES, types: HMR_TYPES });
  });

  it("the two entries load and share executeAsync with ./internal", async () => {
    const bootstrap = await load("@gwenjs/core/bootstrap");
    const hmr = await load("@gwenjs/core/hmr");
    const internal = await load("@gwenjs/core/internal");
    expect(sortedKeys(bootstrap)).toEqual(BOOTSTRAP_VALUES);
    expect(sortedKeys(hmr)).toEqual(HMR_VALUES);
    expect(bootstrap?.executeAsync === internal?.executeAsync).toBe(true);
  });

  it("tsconfig paths map both specifiers", () => {
    const paths = recordAt(
      recordAt(readJson(`${repoRoot}tsconfig.base.json`), "compilerOptions"),
      "paths",
    );
    expect(paths?.["@gwenjs/core/bootstrap"]).toEqual(["./packages/core/src/bootstrap.ts"]);
    expect(paths?.["@gwenjs/core/hmr"]).toEqual(["./packages/core/src/hmr-entry.ts"]);
  });
});
