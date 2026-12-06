import { existsSync, readFileSync } from "node:fs";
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

  it("an inactive velocity is an explicit undefined cast", () => {
    const body = source(join(testsDir, "composables/use-dynamic-body.test.ts"));
    expect(body.includes("Reflect.apply")).toBe(false);
    expect(body).toContain(
      "// boundary: an inactive body has no stored velocity; the composable maps that to zero",
    );
  });
});
