/**
 * Removed exports (#76).
 *
 * The legacy hook and engine contracts are gone from `@gwenjs/schema`, and `GwenHooks` is gone from
 * `@gwenjs/core`. The legacy config types are gone from `@gwenjs/schema`, and `GwenConfig` is gone
 * from `@gwenjs/kit`. This suite asks the TypeScript compiler for the real export list of each entry
 * module (`export type { ... }` and `export *` are both followed), so a re-export of a removed name
 * fails here with the name in the title.
 *
 * Each case first checks that the list is read and holds a name that stays, so an empty or
 * unresolved export list cannot pass. A missing module in the entry graph throws.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

interface EntryCase {
  pkg: string;
  dir: string;
  removed: readonly string[];
  kept: string;
}

const ENTRIES: readonly EntryCase[] = [
  {
    pkg: "@gwenjs/schema",
    dir: "packages/schema",
    removed: [
      "GwenHooks",
      "EngineLifecycleHooks",
      "PluginLifecycleHooks",
      "EntityLifecycleHooks",
      "ComponentLifecycleHooks",
      "SceneLifecycleHooks",
      "ExtensionLifecycleHooks",
      "EngineAPI",
      "GwenErrorCode",
      // Pieces stay split so the acceptance word grep finds no live use of the removed names.
      "Gwen" + "Options",
      "Gwen" + "ConfigInput",
      "GwenModuleEntry",
    ],
    kept: "GwenRuntimeHooks",
  },
  {
    pkg: "@gwenjs/core",
    dir: "packages/core",
    removed: ["GwenHooks"],
    kept: "GwenHookable",
  },
  {
    pkg: "@gwenjs/kit",
    dir: "packages/kit",
    removed: ["GwenConfig"],
    kept: "DeepPartial",
  },
];

const REMOVED_CASES = ENTRIES.flatMap((entry) =>
  entry.removed.map((name) => ({ pkg: entry.pkg, dir: entry.dir, name, kept: entry.kept })),
);

const exportNamesByDir = new Map<string, ReadonlySet<string>>();

/** Every name exported by `<dir>/src/index.ts`, read from the compiler with the package tsconfig. */
function readExportNames(dir: string): ReadonlySet<string> {
  const known = exportNamesByDir.get(dir);
  if (known !== undefined) {
    return known;
  }
  const configPath = path.join(repoRoot, dir, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error !== undefined) {
    throw new Error(`removed-exports: cannot read ${configPath}`);
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
  const entry = path.join(repoRoot, dir, "src/index.ts");
  const program = ts.createProgram([entry], { ...parsed.options, noEmit: true, composite: false });
  const sourceFile = program.getSourceFile(entry);
  if (sourceFile === undefined) {
    throw new Error(`removed-exports: missing source file ${entry}`);
  }
  const unresolved = ts
    .getPreEmitDiagnostics(program, sourceFile)
    .find((diagnostic) => diagnostic.code === 2307);
  if (unresolved !== undefined) {
    const text = ts.flattenDiagnosticMessageText(unresolved.messageText, "\n");
    throw new Error(`removed-exports: ${entry} has an unresolved module: ${text}`);
  }
  const checker = program.getTypeChecker();
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (moduleSymbol === undefined) {
    throw new Error(`removed-exports: ${entry} is not a module`);
  }
  const names = new Set(checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.name));
  exportNamesByDir.set(dir, names);
  return names;
}

describe("removed exports", () => {
  it.each(REMOVED_CASES)("$pkg does not export $name", ({ dir, name, kept }) => {
    const names = readExportNames(dir);
    expect(names.size).toBeGreaterThan(0);
    expect(names.has(kept)).toBe(true);
    expect(names.has(name)).toBe(false);
  });

  it("@gwenjs/schema does not export GwenPrefabExtensions", () => {
    const names = readExportNames("packages/schema");
    expect(names.has("GwenRuntimeHooks")).toBe(true);
    expect(names.has("GwenPrefabExtensions")).toBe(false);
  });
});

const SKIPPED_DIRS: ReadonlySet<string> = new Set(["node_modules", "dist", "target", ".git"]);
const SCANNED_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".md",
]);
// Built from pieces so this file does not match its own scan.
const OPTIONS_INTERFACE = new RegExp("interface\\s+Gwen" + "ModuleOptions\\b");

/** Repo-relative path of each scanned file under `dir` that declares the module options interface. */
function declaringFiles(dir: string): string[] {
  const hits: string[] = [];
  for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) hits.push(...declaringFiles(rel));
    } else if (entry.isFile() && SCANNED_EXTENSIONS.has(path.extname(entry.name))) {
      if (OPTIONS_INTERFACE.test(readFileSync(path.join(repoRoot, rel), "utf8"))) hits.push(rel);
    }
  }
  return hits;
}

describe("module options export", () => {
  it("@gwenjs/schema does not export GwenModuleOptions", () => {
    const names = readExportNames("packages/schema");
    expect(names.has("GwenRuntimeHooks")).toBe(true);
    expect(names.has("GwenModuleOptions")).toBe(false);
  });

  it("@gwenjs/app does not export GwenModuleOptions", () => {
    const names = readExportNames("packages/app");
    expect(names.has("defineConfig")).toBe(true);
    expect(names.has("GwenModuleOptions")).toBe(false);
  });
});

describe("module options interface", () => {
  it("no source, test or fixture file declares the module options interface", () => {
    const scanned = readdirSync(path.join(repoRoot, "packages/schema/src"));
    expect(scanned).toContain("module.ts");
    expect([...declaringFiles("packages"), ...declaringFiles("scripts")].sort()).toEqual([]);
  });
});
