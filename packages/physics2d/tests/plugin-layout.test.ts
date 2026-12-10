import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "plugin");

/** The files of the target layout of the 2D plugin, like the 3D plugin has them. */
const TARGET_FILES = [
  "plugin-context.ts",
  "entity-owner.ts",
  "wasm-errors.ts",
  "body-management.ts",
  "collider-management.ts",
  "collision-events.ts",
  "spatial-queries.ts",
];

/** The source of a plugin file, empty when the file does not exist yet. */
function load(file: string): ts.SourceFile {
  const path = join(pluginDir, file);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

/** True when `P2State` is declared as a statement of the module, not inside a function. */
function declaresP2StateAtModuleLevel(source: ts.SourceFile): boolean {
  return source.statements.some(
    (statement) =>
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name.text === "P2State",
  );
}

describe("Physics2D plugin layout", () => {
  it("missing in 2D is the four body, collider, event and query files while P2State sits in plugin-context", () => {
    const missing = TARGET_FILES.filter((file) => !existsSync(join(pluginDir, file)));

    expect(missing).toEqual([
      "body-management.ts",
      "collider-management.ts",
      "collision-events.ts",
      "spatial-queries.ts",
    ]);
    expect(declaresP2StateAtModuleLevel(load("plugin-context.ts"))).toBe(true);
    expect(declaresP2StateAtModuleLevel(load("index.ts"))).toBe(false);
  });
});
