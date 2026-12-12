/**
 * `physics:layer-inline` lives in physics-core and reads only the public transform context.
 * The pipeline tests that need `gwen()` from `@gwenjs/vite` are in physics2d and physics3d.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, "..", "src");
const UNIT = "physics:layer-inline";

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) found.push(path);
  }
  return found;
}

describe("physics:layer-inline in physics-core", () => {
  it("src exports physics:layer-inline, no vite import", async () => {
    const unitFile = join(srcDir, "transforms", "layer-inline.ts");
    expect(existsSync(unitFile), "src/transforms/layer-inline.ts").toBe(true);
    const mod: Record<string, unknown> = await import("../src/transforms/layer-inline.js");
    const create = mod["createLayerInlineTransform"];
    const unit = typeof create === "function" ? create("@acme/physics-x") : undefined;
    expect(
      typeof unit === "object" && unit !== null && "name" in unit ? unit.name : undefined,
    ).toBe(UNIT);
    for (const file of sourceFiles(srcDir)) {
      expect(readFileSync(file, "utf8"), file).not.toContain("@gwenjs/vite");
    }
  });
});

describe("physics:layer-inline names no dimension package", () => {
  it("layer-inline names no physics2d or physics3d package", () => {
    const text = readFileSync(join(srcDir, "transforms", "layer-inline.ts"), "utf8");
    expect(text).not.toContain("@gwenjs/physics2d");
    expect(text).not.toContain("@gwenjs/physics3d");
  });
});
