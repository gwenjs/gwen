/**
 * The size row of engine-entities.ts shrinks with the units that left it.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ENTRY = "packages/core/src/engine/engine-entities.ts";
const BASE_COUNT = 723;
const BASE_REASON = "no ticket of #759 splits this file yet";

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

describe("engine-entities size row", () => {
  it("the size row is lowered to the measured count", async () => {
    const codeLines = await loadCodeLines();
    const measured = codeLines(readFileSync(path.join(repoRoot, ENTRY), "utf8"), false);
    const baseline: unknown = JSON.parse(
      readFileSync(path.join(repoRoot, "architecture/baseline.json"), "utf8"),
    );
    const entries: unknown =
      typeof baseline === "object" && baseline !== null ? Reflect.get(baseline, "entries") : [];
    const rows = Array.isArray(entries)
      ? entries.filter(
          (entry: unknown) =>
            typeof entry === "object" &&
            entry !== null &&
            Reflect.get(entry, "rule") === "size:ts" &&
            Reflect.get(entry, "file") === ENTRY,
        )
      : [];

    expect(rows).toHaveLength(1);
    const row: unknown = rows[0];
    if (typeof row !== "object" || row === null) throw new Error("no size row");
    expect(measured).toBeLessThan(BASE_COUNT);
    expect(Reflect.get(row, "count")).toBe(measured);
    expect(Reflect.get(row, "reason")).not.toBe(BASE_REASON);
  });
});
