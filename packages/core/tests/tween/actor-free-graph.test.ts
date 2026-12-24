/** A game that uses only `useTimer` or tweens takes no actor code: walk the imports of both. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../../src/", import.meta.url));

/** The source file a relative specifier of `from` names, or null. */
function resolveImport(from: string, specifier: string): string | null {
  const path = resolve(dirname(from), specifier.replace(/\.js$/, ""));
  return (
    [`${path}.ts`, `${path}/index.ts`, path].find(
      (file) => file.endsWith(".ts") && existsSync(file),
    ) ?? null
  );
}

/** The modules `source` loads at run time: a type-only import is erased. */
function loaded(source: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  for (const statement of source.statements) {
    let specifier: ts.Expression | undefined;
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly !== true) specifier = statement.moduleSpecifier;
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      specifier = statement.moduleSpecifier;
    }
    if (specifier !== undefined && ts.isStringLiteral(specifier)) specifiers.push(specifier.text);
  }
  return specifiers.filter((specifier) => specifier.startsWith("."));
}

/** What `entry` pulls in: whether it defines `_currentActor`, and the actor files it reaches. */
function walk(entry: string): { slot: boolean; actor: string[] } {
  const seen = new Set<string>();
  const queue = [resolve(src, entry)];
  let slot = false;
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    slot ||= /\bexport const _currentActor\b/.test(text);
    for (const specifier of loaded(ts.createSourceFile(file, text, ts.ScriptTarget.Latest))) {
      const next = resolveImport(file, specifier);
      if (next !== null) queue.push(next);
    }
  }
  const actor = [...seen].map((file) => relative(src, file)).filter((f) => f.startsWith("actor"));
  return { slot, actor };
}

describe("the import graph of timers and tweens", () => {
  it("no actor import", () => {
    expect([walk("hooks/use-timer.ts"), walk("tween/index.ts")]).toEqual([
      { slot: true, actor: [] },
      { slot: true, actor: [] },
    ]);
  });
});
