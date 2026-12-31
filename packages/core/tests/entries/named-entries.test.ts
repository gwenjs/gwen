/**
 * The `@gwenjs/core/bootstrap` and `@gwenjs/core/hmr` entries: declared in `exports`, listed
 * in the public API snapshot, loadable, and mapped in `tsconfig.base.json`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { executeAsync } from "../../src/engine/context";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const BOOTSTRAP_VALUES = [
  "TweenPlugin",
  "WasmBridgeImpl",
  "asyncContext",
  "asyncEach",
  "executeAsync",
  "holdWhenHidden",
  "runScenePreload",
  "sceneRuntimeOf",
  "startScenes",
];
const BOOTSTRAP_TYPES = ["TweenPluginOptions", "VisibilitySource"];
const HMR_VALUES = [
  "hotCompareComponent",
  "hotReplaceActor",
  "hotReplaceLayout",
  "hotReplacePlugin",
  "hotReplaceScene",
  "hotReplaceSystem",
  "hotReplaceZone",
];
const HMR_TYPES = ["GwenHotKind", "GwenHotReloadReason", "GwenHotReport"];
const BUILT_IMPORTS = ["asyncContext", "asyncEach", "executeAsync"];

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function exportsMap(): Record<string, unknown> | null {
  const manifest = readJson(`${coreDir}package.json`);
  return isRecord(manifest) && isRecord(manifest.exports) ? manifest.exports : null;
}

function exportKeys(): string[] {
  const map = exportsMap();
  return map === null ? [] : Object.keys(map);
}

function snapshotBlock(subpath: string): { values: unknown; types: unknown } | null {
  const snapshot = readJson(`${coreDir}public-api.snap.json`);
  if (!isRecord(snapshot)) return null;
  const block = new Map(Object.entries(snapshot)).get(subpath);
  if (!isRecord(block)) return null;
  return { values: block.values, types: block.types };
}

/** A variable specifier keeps Vite from failing the whole file on a missing export. */
async function load(specifier: string): Promise<Record<string, unknown> | null> {
  try {
    const loaded: unknown = await import(/* @vite-ignore */ specifier);
    return isRecord(loaded) ? Object.fromEntries(Object.entries(loaded)) : null;
  } catch {
    return null;
  }
}

/** The leading doc comment of `bootstrap.ts`, on one line. */
function bootstrapHeader(): string {
  const source = readFileSync(`${coreDir}src/bootstrap.ts`, "utf8");
  const header = /^\/\*\*[\s\S]*?\*\//.exec(source)?.[0] ?? "";
  return header.replace(/\n\s*\*\s?/g, " ");
}

/** The hand-written text of the `./bootstrap` README section, without the generated block. */
function bootstrapReadmeProse(): string {
  const readme = readFileSync(`${coreDir}README.md`, "utf8");
  const section = readme.split("\n### `./bootstrap`\n")[1]?.split("\n### ")[0] ?? "";
  return section.replace(/<!-- readme-exports:start[\s\S]*?<!-- readme-exports:end -->/g, "");
}

function sortedKeys(moduleValue: Record<string, unknown> | null): string[] | null {
  return moduleValue === null ? null : Object.keys(moduleValue).sort();
}

describe("named core entries", () => {
  it("core exports ./bootstrap and ./hmr", () => {
    const keys = exportKeys();
    expect(keys).toContain("./bootstrap");
    expect(keys).toContain("./hmr");
    const map = new Map(Object.entries(exportsMap() ?? {}));
    expect(map.get("./bootstrap")).toEqual({
      types: "./dist/bootstrap.d.ts",
      import: "./dist/bootstrap.js",
    });
    expect(map.get("./hmr")).toEqual({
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

  it("the two entries load and share executeAsync", async () => {
    const bootstrap = await load("@gwenjs/core/bootstrap");
    const hmr = await load("@gwenjs/core/hmr");
    expect(sortedKeys(bootstrap)).toEqual(BOOTSTRAP_VALUES);
    expect(sortedKeys(hmr)).toEqual(HMR_VALUES);
    expect(bootstrap?.executeAsync === executeAsync).toBe(true);
  });

  it("bootstrap exports asyncEach", async () => {
    const bootstrap = await load("@gwenjs/core/bootstrap");
    expect(typeof bootstrap?.asyncEach).toBe("function");
  });

  it("bootstrap lists startScenes, holdWhenHidden and sceneRuntimeOf and not the old bridge plugin", async () => {
    const oldBridge = `${"Scene"}${"EnginePlugin"}`;
    const snapshot = snapshotBlock("./bootstrap");
    const bootstrap = await load("@gwenjs/core/bootstrap");
    const wanted = ["startScenes", "holdWhenHidden", "sceneRuntimeOf"];
    expect({
      snapshotHasWanted: wanted.filter(
        (name) => Array.isArray(snapshot?.values) && snapshot.values.includes(name),
      ),
      snapshotHasOld: Array.isArray(snapshot?.values) && snapshot.values.includes(oldBridge),
      moduleHasWanted: wanted.filter((name) => bootstrap !== null && name in bootstrap),
      moduleHasOld: bootstrap !== null && oldBridge in bootstrap,
    }).toEqual({
      snapshotHasWanted: wanted,
      snapshotHasOld: false,
      moduleHasWanted: wanted,
      moduleHasOld: false,
    });
  });

  it("tsconfig paths map both specifiers", () => {
    const tsconfig = readJson(`${repoRoot}tsconfig.base.json`);
    const options = isRecord(tsconfig) ? tsconfig.compilerOptions : undefined;
    const paths = isRecord(options) && isRecord(options.paths) ? options.paths : {};
    expect(paths["@gwenjs/core/bootstrap"]).toEqual(["./packages/core/src/bootstrap.ts"]);
    expect(paths["@gwenjs/core/hmr"]).toEqual(["./packages/core/src/hmr-entry.ts"]);
  });

  it("core has no router subpath", () => {
    const tsconfig = readJson(`${repoRoot}tsconfig.base.json`);
    const options = isRecord(tsconfig) ? tsconfig.compilerOptions : undefined;
    const paths = isRecord(options) && isRecord(options.paths) ? options.paths : {};
    const build = readFileSync(`${coreDir}vite.config.ts`, "utf8");
    expect({
      exported: exportKeys().includes("./router/module"),
      snapshot: snapshotBlock("./router/module"),
      path: paths["@gwenjs/core/router/module"],
      buildEntry: build.includes("router/module"),
    }).toEqual({ exported: false, snapshot: null, path: undefined, buildEntry: false });
  });

  it("the router module specifier does not load", async () => {
    expect(await load("@gwenjs/core/router/module")).toBeNull();
  });

  it("bootstrap header names the built imports that keep their shape", () => {
    const header = bootstrapHeader();
    expect({
      names: BUILT_IMPORTS.filter((name) => header.includes(name)),
      rule: header.includes("keep their shape until the next major: a new shape takes a new name"),
      list: header.includes("packages/vite/src/pipeline/built-imports.ts"),
      audience: header.includes("Framework packages and generated code only."),
    }).toEqual({ names: BUILT_IMPORTS, rule: true, list: true, audience: true });
  });

  it("bootstrap README names them outside the generated block", () => {
    const prose = bootstrapReadmeProse();
    expect({
      names: BUILT_IMPORTS.filter((name) => prose.includes(name)),
      audience: prose.includes("framework packages and generated code only"),
    }).toEqual({ names: BUILT_IMPORTS, audience: true });
  });
});
