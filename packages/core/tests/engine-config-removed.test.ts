import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function read(relative: string): string {
  return readFileSync(`${REPO_ROOT}${relative}`, "utf8");
}

/** The quoted names of the `"@gwenjs/core"` array of the generated conformance entries. */
function coreEntryNames(): string[] {
  const source = read("packages/plugin-conformance/src/framework-entries.generated.ts");
  const start = source.indexOf('"@gwenjs/core": [');
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("]", start);
  return [...source.slice(start, end).matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
}

/** The names the core entry exports, values and types, as the compiler resolves them. */
function coreEntryExports(): string[] {
  const entry = `${REPO_ROOT}packages/core/src/index.ts`;
  const program = ts.createProgram([entry], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    skipLibCheck: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  expect(source).toBeDefined();
  const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  expect(moduleSymbol).toBeDefined();
  return moduleSymbol === undefined
    ? []
    : checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.getName());
}

describe("EngineConfig is gone from core", () => {
  it("EngineConfig is not exported from the core entry", () => {
    const names = coreEntryExports();
    expect(names).toContain("GwenEngineOptions");
    expect(names).not.toContain("EngineConfig");
  });

  it("the core snapshot and the conformance entries do not list EngineConfig", () => {
    const snapshot: Record<string, { values?: string[]; types?: string[] }> = JSON.parse(
      read("packages/core/public-api.snap.json"),
    );
    const root = snapshot["."];
    expect(root).toBeDefined();
    const listed = [...(root?.values ?? []), ...(root?.types ?? [])];
    expect(listed).toContain("GwenEngineOptions");
    expect(listed).not.toContain("EngineConfig");
    const entries = coreEntryNames();
    expect(entries).toContain("GwenEngineOptions");
    expect(entries).not.toContain("EngineConfig");
  });

  it("engine-config.ts is gone and types.test.ts does not use EngineConfig", () => {
    expect(existsSync(`${REPO_ROOT}packages/core/src/types/engine-config.ts`)).toBe(false);
    const typesTest = read("packages/core/tests/types.test.ts");
    expect(typesTest).not.toMatch(/\bEngineConfig\b/);
  });

  it("the L0 row names ENGINE_DEFAULTS in EN and FR", () => {
    for (const file of ["docs/essentials/engine.md", "docs/fr/essentials/engine.md"]) {
      const row = read(file)
        .split("\n")
        .find((line) => line.startsWith("| L0 |"));
      expect(row, file).toBeDefined();
      expect(row, file).toContain("ENGINE_DEFAULTS");
    }
  });
});
