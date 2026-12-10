/**
 * The WASM error mapping lives in `src/bridge/wasm-errors.ts`. Files are read as text and parsed with
 * the TypeScript parser: the test follows declarations and module specifiers, not a regex on lines.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

const MAPPING_NAMES = [
  "SharedInstancePanicError",
  "bridgePoisoners",
  "poisonWasmBridge",
  "toGwenWasmError",
  "trapExports",
] as const;

function parse(relative: string): ts.SourceFile {
  const file = path.join(srcRoot, relative);
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
}

/** Names declared at the top level of a file, exported or not. */
function declaredNames(source: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      names.push(statement.name.text);
    }
  }
  return names.sort();
}

/** Names carrying an `export` modifier on a top-level declaration. */
function exportedDeclarations(source: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const statement of source.statements) {
    const exported =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      names.push(statement.name.text);
    }
  }
  return names.sort();
}

/** `export { a, b } from "<specifier>"` declarations: specifier and exported names. */
function reExports(source: ts.SourceFile): { from: string; names: string[] }[] {
  const out: { from: string; names: string[] }[] = [];
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      out.push({
        from: statement.moduleSpecifier.text,
        names: statement.exportClause.elements.map((e) => e.name.text).sort(),
      });
    }
  }
  return out;
}

/** `import { a } from "<specifier>"` declarations: specifier and imported names. */
function imports(source: ts.SourceFile): { from: string; names: string[] }[] {
  const out: { from: string; names: string[] }[] = [];
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      out.push({
        from: statement.moduleSpecifier.text,
        names: statement.importClause.namedBindings.elements.map((e) => e.name.text).sort(),
      });
    }
  }
  return out;
}

describe("wasm error mapping move", () => {
  it("wasm-errors.ts declares the error mapping and exports its shared names", () => {
    expect(existsSync(path.join(srcRoot, "bridge/wasm-errors.ts"))).toBe(true);
    const source = parse("bridge/wasm-errors.ts");
    expect(declaredNames(source)).toEqual([...MAPPING_NAMES]);
    expect(exportedDeclarations(source)).toEqual([...MAPPING_NAMES]);
  });

  it("wasm-bridge.ts re-exports the two names and no longer declares the mapping", () => {
    const source = parse("bridge/wasm-bridge.ts");
    expect(
      declaredNames(source).filter((n) => (MAPPING_NAMES as readonly string[]).includes(n)),
    ).toEqual([]);
    expect(reExports(source).filter((r) => r.from.startsWith("./wasm-errors"))).toEqual([
      { from: "./wasm-errors.js", names: ["poisonWasmBridge", "toGwenWasmError"] },
    ]);
  });

  it("the three importers name bridge/wasm-errors", () => {
    const layout = imports(parse("actor/runtime/use-layout.ts")).filter((i) =>
      i.names.includes("toGwenWasmError"),
    );
    expect(layout).toEqual([{ from: "../../bridge/wasm-errors", names: ["toGwenWasmError"] }]);

    const policy = imports(parse("engine/engine-error-policy.ts")).filter((i) =>
      i.names.includes("poisonWasmBridge"),
    );
    expect(policy).toEqual([{ from: "../bridge/wasm-errors.js", names: ["poisonWasmBridge"] }]);

    const internal = reExports(parse("internal.ts")).filter((r) =>
      r.names.some((n) => n === "poisonWasmBridge" || n === "toGwenWasmError"),
    );
    expect(internal).toEqual([
      { from: "./bridge/wasm-errors", names: ["poisonWasmBridge", "toGwenWasmError"] },
    ]);
  });
});
