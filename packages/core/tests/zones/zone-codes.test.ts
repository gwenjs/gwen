import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const ZONE_CODES = [
  "ZONE_OPTIONS",
  "ZONE_UNKNOWN",
  "ZONE_LOAD_FAILED",
  "ZONE_UNLOAD_FAILED",
  "ZONE_UNLOADED",
  "ZONE_HOOK_FAILED",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The rows of `errors.table.json` that name a zone code, by name. */
function zoneRows(): Map<string, Record<string, unknown>> {
  const table: unknown = JSON.parse(readFileSync(`${coreDir}errors.table.json`, "utf8"));
  const codes = isRecord(table) && Array.isArray(table["codes"]) ? table["codes"] : [];
  const rows = new Map<string, Record<string, unknown>>();
  for (const row of codes) {
    if (isRecord(row) && typeof row["name"] === "string" && row["name"].startsWith("ZONE_")) {
      rows.set(row["name"], row);
    }
  }
  return rows;
}

describe("zone error codes", () => {
  it("the six zone codes are constant-false rows with both page anchors", () => {
    const rows = zoneRows();
    expect([...rows.keys()].sort()).toEqual([...ZONE_CODES].sort());
    for (const name of ZONE_CODES) {
      expect([name, rows.get(name)?.["constant"]]).toEqual([name, false]);
    }
    for (const page of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const text = readFileSync(`${repoRoot}${page}`, "utf8");
      for (const name of ZONE_CODES) {
        const anchor = `### CORE:${name} {#core-${name.toLowerCase().replaceAll("_", "-")}}`;
        expect([page, name, text.includes(anchor)]).toEqual([page, name, true]);
      }
    }
  });
});
