import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(testsDir, "..", "src", "plugin");
const baselinePath = join(testsDir, "..", "..", "..", "architecture", "baseline.json");

/** The source of a plugin file, empty when the file does not exist yet. */
function load(file: string): ts.SourceFile {
  const path = join(pluginDir, file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

/** The names of the function declarations of the module, in source order. */
function declaredFunctions(source: ts.SourceFile): string[] {
  return source.statements.flatMap((statement) =>
    ts.isFunctionDeclaration(statement) && statement.name ? [statement.name.text] : [],
  );
}

/** The names a module exports through `export function`. */
function exportedFunctions(source: ts.SourceFile): string[] {
  return source.statements.flatMap((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name &&
    ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ? [statement.name.text]
      : [],
  );
}

/** The module specifier of every import declaration, with the names it imports. */
function imports(source: ts.SourceFile): { from: string; names: string[] }[] {
  return source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      return [];
    }
    const bindings = statement.importClause?.namedBindings;
    const names =
      bindings && ts.isNamedImports(bindings) ? bindings.elements.map((e) => e.name.text) : [];
    return [{ from: statement.moduleSpecifier.text, names }];
  });
}

describe("Physics3D collider-wasm layout", () => {
  it("collider-wasm exports addColliderWasm exactly once", () => {
    const source = load("collider-wasm.ts");

    expect(declaredFunctions(source).filter((name) => name === "addColliderWasm").length).toBe(1);
    expect(exportedFunctions(source).filter((name) => name === "addColliderWasm").length).toBe(1);
  });

  it("collider-management imports addColliderWasm and declares none", () => {
    const source = load("collider-management.ts");

    expect(declaredFunctions(source)).not.toContain("addColliderWasm");
    const fromWasm = imports(source).filter((entry) => entry.from === "./collider-wasm");
    expect(fromWasm.flatMap((entry) => entry.names)).toEqual(["addColliderWasm"]);
  });

  it("collider-management no longer imports the bvh and array-buffer modules", () => {
    const specifiers = imports(load("collider-management.ts")).map((entry) => entry.from);

    expect(
      specifiers.filter((from) => from === "./bvh" || from === "../internal/array-buffer"),
    ).toEqual([]);
  });

  it("the baseline has no size:ts row for collider-management", () => {
    const baseline: { entries: { rule: string; file: string }[] } = JSON.parse(
      readFileSync(baselinePath, "utf8"),
    );

    const rows = baseline.entries.filter(
      (entry) =>
        entry.rule === "size:ts" &&
        entry.file === "packages/physics3d/src/plugin/collider-management.ts",
    );
    expect(rows).toEqual([]);
  });
});
