import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function excludeOf(relative: string): unknown[] {
  const parsed: unknown = JSON.parse(readFileSync(path.resolve(here, relative), "utf8"));
  return isRecord(parsed) && Array.isArray(parsed.exclude) ? parsed.exclude : [];
}

describe("attw spawn", () => {
  it("does not shim a missing event emitter", () => {
    const source = readFileSync(path.join(here, "../src/check-attw.ts"), "utf8");
    expect(source.includes("isSpawnEvents")).toBe(false);
  });

  // The renderer-core framework conformance test moved here, so renderer-core no longer
  // excludes it from its test typecheck. This package's tsconfig.test.json includes it
  // (run it with `pnpm exec tsc --noEmit -p tsconfig.test.json`). The root `pnpm typecheck`
  // does not run that file for this package yet: it only runs tsconfig.json, which holds `src`.
  it("typechecks the moved renderer-core framework conformance test here", () => {
    const moved = "tests/packages/renderer-core/framework-conformance.test.ts";
    const rendererExclude = excludeOf("../../renderer-core/tsconfig.test.json");
    const hereExclude = excludeOf("../tsconfig.test.json");
    expect([
      existsSync(path.resolve(here, "..", moved)),
      rendererExclude.includes("tests/framework-conformance.test.ts"),
      hereExclude.some((entry) => moved.startsWith(String(entry))),
    ]).toEqual([true, false, false]);
  });
});
