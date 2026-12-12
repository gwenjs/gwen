/**
 * Two orders were tuned on purpose and nothing else fails when they move.
 * `970087ffe`: `engine-errors.ts` re-exports the transform errors first, which cuts the
 * `hello-light` gzip size. `2e95f133e`: `errors.table.json` lists `HISTORY_BUFFERS_UNAVAILABLE`
 * right after `OUTSIDE_LAYOUT_CONTEXT`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The module specifier of every `export ... from "..."`, in source order. */
function reExportSpecifiers(file: string): string[] {
  const sourceFile = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: string[] = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      found.push(statement.moduleSpecifier.text);
    }
  }
  return found;
}

describe("tuned orders", () => {
  it("engine-errors re-exports keep their tuned order", () => {
    expect(reExportSpecifiers(path.join(coreRoot, "src/engine/engine-errors.ts"))).toEqual([
      "../errors.generated.js",
      "../core/error-classes/transform",
      "../core/error-classes/transform",
      "../core/error-classes/plugin",
      "../core/error-classes/plugin",
      "../core/error-classes/wasm",
      "../core/error-classes/wasm",
      "../core/error-classes/component",
      "../core/error-classes/engine-state",
      "../core/error-classes/engine-state",
      "../core/error-classes/actor",
      "../core/error-classes/hooks",
      "../core/error-classes/scene-router",
    ]);
  });

  it("HISTORY_BUFFERS_UNAVAILABLE keeps its position", () => {
    const table: unknown = JSON.parse(
      readFileSync(path.join(coreRoot, "errors.table.json"), "utf8"),
    );
    const codes =
      typeof table === "object" && table !== null && "codes" in table && Array.isArray(table.codes)
        ? table.codes
        : [];
    const names = codes.map((row: unknown) =>
      typeof row === "object" && row !== null && "name" in row ? row.name : undefined,
    );
    const at = names.indexOf("HISTORY_BUFFERS_UNAVAILABLE");
    expect(at).toBe(14);
    expect(names[at - 1]).toBe("OUTSIDE_LAYOUT_CONTEXT");
    expect(names[at + 1]).toBe("OUTSIDE_CLEANUP_CONTEXT");
  });
});
