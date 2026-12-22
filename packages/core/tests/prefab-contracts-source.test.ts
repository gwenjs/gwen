/**
 * The prefab spawn contract is declared in `@gwenjs/schema`. The two core runtime files that held
 * it keep no declaration of it: a re-export is fine, a second declaration is not.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = ["prefab-types.ts", "define-prefab.ts"] as const;
const CONTRACT = ["PrefabSetter", "PrefabInit", "PrefabDefinition", "PrefabEntries"] as const;

function declared(file: string): string[] {
  const full = path.resolve(here, "../src/actor/runtime", file);
  const source = ts.createSourceFile(
    full,
    readFileSync(full, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const names: string[] = [];
  for (const statement of source.statements) {
    if (
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isFunctionDeclaration(statement)
    ) {
      if (statement.name !== undefined) names.push(statement.name.text);
    }
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    }
  }
  return names;
}

describe("prefab contract source", () => {
  it("core declares no prefab contract type", () => {
    for (const file of FILES) {
      const names = declared(file);
      for (const name of CONTRACT) {
        expect(names, `${file} declares ${name}`).not.toContain(name);
      }
    }
  });
});
