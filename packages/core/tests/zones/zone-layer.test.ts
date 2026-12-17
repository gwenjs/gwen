import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreSrc = fileURLToPath(new URL("../../src/", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The `paths` of the `entries` layer of the core layers rule in `architecture/map.json`. */
function entryPaths(): unknown[] {
  const map: unknown = JSON.parse(readFileSync(`${repoRoot}architecture/map.json`, "utf8"));
  const rules = isRecord(map) && Array.isArray(map["rules"]) ? map["rules"] : [];
  for (const rule of rules) {
    if (!isRecord(rule) || rule["kind"] !== "layers" || !Array.isArray(rule["layers"])) continue;
    for (const layer of rule["layers"]) {
      if (isRecord(layer) && layer["name"] === "entries" && Array.isArray(layer["paths"])) {
        return layer["paths"];
      }
    }
  }
  return [];
}

/** Every module specifier a source file imports or re-exports. */
function specifiers(code: string): string[] {
  return [...code.matchAll(/(?:from\s*|import\s*\(?\s*)["']([^"']+)["']/g)].map(
    (match) => match[1] ?? "",
  );
}

describe("zone layer", () => {
  it("zone-entry is an entries file and scene/runtime imports no zones", () => {
    expect(entryPaths()).toContain("zone-entry.ts");
    const runtime = `${coreSrc}scene/runtime/`;
    const files = readdirSync(runtime).filter((file) => file.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(5);
    const importers = files.filter((file) =>
      specifiers(readFileSync(`${runtime}${file}`, "utf8")).some((spec) =>
        /(^|\/)(zones|zone-entry)(\/|\.|$)/.test(spec),
      ),
    );
    expect(importers).toEqual([]);
  });
});
