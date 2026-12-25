/** A 2D dynamic body has a shape: each actor example that declares one names it. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  "api/physics2d.md",
  "physics/physics2d-composables.md",
  "advanced/actor-pool.md",
].flatMap((page) => [`docs/${page}`, `docs/fr/${page}`]);

/** The calls of `name` under `node`, itself included. */
function callsOf(node: ts.Node, name: RegExp): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression)) {
      if (name.test(child.expression.text)) found.push(child);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** True when the options literal of `call` has a `shape` property. */
function namesShape(call: ts.CallExpression): boolean {
  const [options] = call.arguments;
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return false;
  return options.properties.some((property) => property.name?.getText() === "shape");
}

/** The `defineActor` blocks of `page` that call `useDynamicBody`: their place and their shape. */
function dynamicActors(page: string): { at: string; shaped: boolean }[] {
  const fences = extractFences(readFileSync(path.join(repoRoot, page), "utf8"), page);
  return fences
    .filter((fence) => fence.language === "ts" || fence.language === "typescript")
    .flatMap((fence) => {
      const source = ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
      return callsOf(source, /^defineActor$/).flatMap((actor) => {
        const bodies = callsOf(actor, /^useDynamicBody$/);
        if (bodies.length === 0) return [];
        const { line } = source.getLineAndCharacterOfPosition(actor.getStart());
        const shaped = callsOf(actor, /^use\w*Collider$/).length > 0 || bodies.some(namesShape);
        return [{ at: `${page}:${fence.line + line + 1}`, shaped }];
      });
    });
}

describe("the 2D dynamic body examples", () => {
  it("every 2D dynamic body example declares a shape", () => {
    const actors = PAGES.map((page) => ({ page, found: dynamicActors(page) }));
    // A page where the scan finds no actor proves nothing.
    expect(actors.filter(({ found }) => found.length === 0).map(({ page }) => page)).toEqual([]);
    const bare = actors.flatMap(({ found }) => found.filter(({ shaped }) => !shaped));
    expect(bare.map(({ at }) => at)).toEqual([]);
  });
});
