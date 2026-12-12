import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { CoreVariant } from "../src/index";

const source = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/index.ts"),
  "utf8",
);

describe("vite CoreVariant", () => {
  it("index re-exports CoreVariant from the generated file", () => {
    expect(source).toMatch(/export type \{\s*CoreVariant\s*\} from "\.\/core-variant\.generated"/);
    expect(source).not.toMatch(/export type CoreVariant\b/);
    expect(source).not.toMatch(/CORE_VARIANTS/);
  });

  it("equals the three factory names", () => {
    expectTypeOf<CoreVariant>().toEqualTypeOf<"light" | "physics2d" | "physics3d">();
  });
});
