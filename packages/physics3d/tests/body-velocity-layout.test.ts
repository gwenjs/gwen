import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(testsDir, "..", "src", "plugin");
const baselinePath = join(testsDir, "..", "..", "..", "architecture", "baseline.json");

/** The seven impulse and velocity factories that live in `body-velocity.ts`. */
const VELOCITY_FACTORIES = [
  "createApplyImpulse",
  "createApplyAngularImpulse",
  "createApplyTorque",
  "createGetLinearVelocity",
  "createSetLinearVelocity",
  "createGetAngularVelocity",
  "createSetAngularVelocity",
];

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

/** The names of the export lists of the module, with the module each list reads from. */
function exportLists(source: ts.SourceFile): { from: string | undefined; names: string[] }[] {
  return source.statements.flatMap((statement) => {
    if (!ts.isExportDeclaration(statement)) return [];
    const clause = statement.exportClause;
    if (!clause || !ts.isNamedExports(clause)) return [];
    const from =
      statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined;
    return [{ from, names: clause.elements.map((element) => element.name.text) }];
  });
}

/** The names a module exports through `export function` and through export lists. */
function exportedNames(source: ts.SourceFile): string[] {
  const declared = source.statements.flatMap((statement) =>
    ts.isFunctionDeclaration(statement) &&
    statement.name &&
    ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ? [statement.name.text]
      : [],
  );
  return [...declared, ...exportLists(source).flatMap((list) => list.names)];
}

describe("Physics3D body-velocity layout", () => {
  it("body-velocity exports exactly the seven impulse and velocity factories", () => {
    const source = load("body-velocity.ts");

    expect([...exportedNames(source)].sort()).toEqual([...VELOCITY_FACTORIES].sort());
    const declared = declaredFunctions(source);
    expect(
      VELOCITY_FACTORIES.filter((name) => declared.filter((n) => n === name).length !== 1),
    ).toEqual([]);
  });

  it("body-management re-exports the seven factories and keeps createSetKinematicPosition", () => {
    const source = load("body-management.ts");

    const declared = declaredFunctions(source);
    expect(declared.filter((name) => VELOCITY_FACTORIES.includes(name))).toEqual([]);
    expect(declared).toContain("createSetKinematicPosition");
    const reExports = exportLists(source).filter((list) => list.from === "./body-velocity");
    expect(reExports.length).toBe(1);
    expect([...(reExports[0]?.names ?? [])].sort()).toEqual([...VELOCITY_FACTORIES].sort());
  });

  it("the baseline has no size:ts row for body-management", () => {
    const baseline: { entries: { rule: string; file: string }[] } = JSON.parse(
      readFileSync(baselinePath, "utf8"),
    );

    const rows = baseline.entries.filter(
      (entry) =>
        entry.rule === "size:ts" &&
        entry.file === "packages/physics3d/src/plugin/body-management.ts",
    );
    expect(rows).toEqual([]);
  });
});
