import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "../src");

/** The `.ts` files under `src` that match `pattern`, repo-relative to `src`. */
function filesMatching(pattern: RegExp): string[] {
  const files = readdirSync(srcDir, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".ts"),
  );
  expect(files).toContain(join("plugin", "index.ts"));
  return files.filter((file) => pattern.test(readFileSync(join(srcDir, file), "utf8")));
}

describe("physics2d source boundaries", () => {
  it("physics2d source imports nothing from core internal", () => {
    expect(filesMatching(/from\s+["']@gwenjs\/core\/internal["']/)).toEqual([]);
  });

  it("physics2d source holds no bridge cast", () => {
    expect(filesMatching(/as WasmEnginePhysics2D|as WebAssembly\.Memory/)).toEqual([]);
  });
});
