import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));

function source(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

describe("typecheck boundaries", () => {
  it("vite plugins from gwen cross one named boundary", () => {
    const helper = source(join(testsDir, "support/local-vite-plugin.ts"));
    const bvh = source(join(testsDir, "vite-plugin-bvh.test.ts"));
    const pipeline = source(join(testsDir, "vite-plugin.test.ts"));
    expect(helper).toContain("as Plugin");
    expect(helper).toContain("// boundary: @gwenjs/vite resolves a different vite copy");
    expect(bvh.includes("isLocalPlugin")).toBe(false);
    expect(pipeline.includes("isLocalPlugin")).toBe(false);
    expect(bvh).toContain("localVitePlugin");
    expect(pipeline).toContain("localVitePlugin");
  });

  it("physics3d source holds no bridge cast", () => {
    const pluginDir = join(testsDir, "../src/plugin");
    const files = readdirSync(pluginDir).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const text = source(join(pluginDir, name));
      expect(text.includes("as Physics3DBridgeRuntime"), name).toBe(false);
    }
  });
});
