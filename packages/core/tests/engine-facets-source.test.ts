/**
 * `GwenEngine` is the sum of ten facets declared in `src/engine/types/engine.ts`.
 * The file is read as text and parsed with the TypeScript parser: the test follows
 * declarations, not a regex on lines.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const file = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/engine/types/engine.ts",
);

const GROUPS = [
  "Instance",
  "Plugins",
  "Hooks",
  "Context",
  "Lifecycle",
  "WasmModules",
  "Ecs",
  "Config",
  "Disposables",
  "Stats",
] as const;

const FACETS = GROUPS.map((group) => `GwenEngine${group}Facet`);

function interfaces(): Map<string, ts.InterfaceDeclaration> {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found = new Map<string, ts.InterfaceDeclaration>();
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement)) continue;
    const exported = (ts.getModifiers(statement) ?? []).some(
      (m) => m.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exported) found.set(statement.name.text, statement);
  }
  return found;
}

describe("engine.ts facets", () => {
  it("engine.ts exports the ten facets and GwenEngine declares no own member", () => {
    const found = interfaces();
    for (const facet of FACETS) {
      const declared = found.get(facet);
      expect(declared, `${facet} is exported`).toBeDefined();
      expect(declared?.members.length ?? 0, `${facet} holds members`).toBeGreaterThan(0);
    }
    const engine = found.get("GwenEngine");
    expect(engine, "GwenEngine is exported").toBeDefined();
    expect(engine?.members.map((member) => member.getText())).toEqual([]);
    const bases = (engine?.heritageClauses ?? [])
      .flatMap((clause) => clause.types)
      .map((type) => type.getText());
    const plain = bases.filter((text) => !text.includes("GwenPluginEngine")).sort();
    expect(plain).toEqual([...FACETS].sort());
    expect(bases.filter((text) => text.includes("GwenPluginEngine"))).toHaveLength(1);
  });
});
