import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES: readonly string[] = ["docs/api/core-testing.md", "docs/fr/api/core-testing.md"];
const VALUES: readonly string[] = [
  "setActiveEngine",
  "clearActiveEngine",
  "measureAllocations",
  "computeSchemaLayout",
  "componentRegistryFor",
  "setEntityDormant",
  "NO_MEMORY_WASM",
  "wasmDataUrl",
];
const TYPES: readonly string[] = ["AllocationReport", "MeasureAllocOptions"];

function text(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

function snapshotEntry(): { values: unknown; types: unknown } {
  const snap: unknown = JSON.parse(text("packages/core/public-api.snap.json"));
  if (typeof snap !== "object" || snap === null) return { values: [], types: [] };
  const own: unknown = "./testing" in snap ? snap["./testing"] : undefined;
  if (typeof own !== "object" || own === null) return { values: [], types: [] };
  return {
    values: "values" in own ? own.values : undefined,
    types: "types" in own ? own.types : undefined,
  };
}

describe("core testing entry docs", () => {
  it("English and French pages name the 8 values and 2 types, the snapshot lists them and the config links both", () => {
    for (const rel of PAGES) {
      const page = text(rel);
      for (const name of [...VALUES, ...TYPES])
        expect(page, `${rel} ${name}`).toContain(`\`${name}\``);
    }
    const listed = snapshotEntry();
    expect(listed.values).toEqual(expect.arrayContaining([...VALUES]));
    expect(listed.types).toEqual(expect.arrayContaining([...TYPES]));
    const config = text("docs/.vitepress/config.ts");
    expect(config).toContain("link: '/api/core-testing'");
    expect(config).toContain("link: '/fr/api/core-testing'");
  });
});
