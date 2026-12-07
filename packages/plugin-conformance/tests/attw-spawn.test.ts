import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("attw spawn", () => {
  it("does not shim a missing event emitter", () => {
    const source = readFileSync(path.join(here, "../src/check-attw.ts"), "utf8");
    const parsed: unknown = JSON.parse(
      readFileSync(path.resolve(here, "../../renderer-core/tsconfig.test.json"), "utf8"),
    );
    const exclude = isRecord(parsed) && Array.isArray(parsed.exclude) ? parsed.exclude : [];
    expect([
      source.includes("isSpawnEvents"),
      exclude.includes("tests/framework-conformance.test.ts"),
    ]).toEqual([false, true]);
  });
});
