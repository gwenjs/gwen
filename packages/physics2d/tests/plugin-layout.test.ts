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

/** True when `P2State` is declared as a statement of the module, not inside a function. */
function declaresP2StateAtModuleLevel(source: ts.SourceFile): boolean {
  return source.statements.some(
    (statement) =>
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name.text === "P2State",
  );
}

describe("Physics2D plugin layout", () => {
  it("missing in 2D is the seven target files while P2State sits at module level of index", () => {
    const missing = TARGET_FILES.filter((file) => !existsSync(join(pluginDir, file)));
    const text = readFileSync(join(pluginDir, "index.ts"), "utf8");
    const source = ts.createSourceFile("index.ts", text, ts.ScriptTarget.Latest, true);

    expect(missing).toEqual([
      "plugin-context.ts",
      "entity-owner.ts",
      "wasm-errors.ts",
      "body-management.ts",
      "collider-management.ts",
      "collision-events.ts",
      "spatial-queries.ts",
    ]);
    expect(declaresP2StateAtModuleLevel(source)).toBe(true);
  });
});
