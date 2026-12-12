/**
 * The entry of the entity store stays under the size ceiling, so its size row is gone.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ENTRY = "packages/core/src/engine/engine-entities.ts";
const CEILING = 500;

async function loadCodeLines(): Promise<(text: string, rust: boolean) => number> {
  const url = pathToFileURL(path.join(repoRoot, "scripts/arch-size.mjs")).href;
  const mod: unknown = await import(url);
  const fn = typeof mod === "object" && mod !== null ? Reflect.get(mod, "codeLines") : null;
  if (typeof fn !== "function") throw new Error("scripts/arch-size.mjs: no codeLines");
  return (text, rust) => {
    const count: unknown = Reflect.apply(fn, undefined, [text, rust]);
    if (typeof count !== "number") throw new Error("scripts/arch-size.mjs: codeLines is no number");
    return count;
  };
}

function sizeRowsOf(file: string): unknown[] {
  const baseline: unknown = JSON.parse(
    readFileSync(path.join(repoRoot, "architecture/baseline.json"), "utf8"),
  );
  const entries: unknown =
    typeof baseline === "object" && baseline !== null ? Reflect.get(baseline, "entries") : [];
  if (!Array.isArray(entries)) return [];
  return entries.filter(
    (entry: unknown) =>
      typeof entry === "object" &&
      entry !== null &&
      Reflect.get(entry, "rule") === "size:ts" &&
      Reflect.get(entry, "file") === file,
  );
}

describe("engine-entities entry size", () => {
  it("the entry holds at most 500 code lines and has no size row", async () => {
    const codeLines = await loadCodeLines();
    const measured = codeLines(readFileSync(path.join(repoRoot, ENTRY), "utf8"), false);

    expect(measured).toBeLessThanOrEqual(CEILING);
    expect(sizeRowsOf(ENTRY)).toHaveLength(0);
  });
});
