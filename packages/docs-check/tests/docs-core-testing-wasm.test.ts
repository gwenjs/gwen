import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES: readonly string[] = ["docs/api/core-testing.md", "docs/fr/api/core-testing.md"];
const VALUES: readonly string[] = ["wasmArtifactPath", "wasmArtifactDir", "nodeArtefactUrls"];
const TYPE = "SchemaLayout";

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

describe("core testing entry wasm lookups docs", () => {
  it("snapshot lists SchemaLayout under the testing entry", () => {
    expect(snapshotEntry().types).toEqual(expect.arrayContaining([TYPE]));
  });

  it("EN and FR pages and the snapshot name the 3 values and the type", () => {
    for (const rel of PAGES) {
      const page = text(rel);
      for (const name of [...VALUES, TYPE]) expect(page, `${rel} ${name}`).toContain(`\`${name}\``);
    }
    expect(snapshotEntry().values).toEqual(expect.arrayContaining([...VALUES]));
  });
});
