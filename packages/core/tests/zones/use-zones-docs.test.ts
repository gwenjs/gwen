import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreDir = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text of one language of the `ZONE_OPTIONS` row of the table: its cause. */
function causeOf(language: "en" | "fr"): unknown {
  const table: unknown = JSON.parse(readFileSync(`${coreDir}errors.table.json`, "utf8"));
  const codes = isRecord(table) && Array.isArray(table["codes"]) ? table["codes"] : [];
  const row = codes.find((code) => isRecord(code) && code["name"] === "ZONE_OPTIONS");
  const text = isRecord(row) ? row[language] : undefined;
  return isRecord(text) ? text["cause"] : undefined;
}

/** The section of a page that documents `CORE:ZONE_OPTIONS`, up to the next heading. */
function sectionOf(page: string): string {
  const text = readFileSync(`${repoRoot}${page}`, "utf8");
  const start = text.indexOf("### CORE:ZONE_OPTIONS");
  const end = text.indexOf("\n### ", start + 1);
  return start === -1 ? "" : text.slice(start, end === -1 ? undefined : end);
}

describe("ZONE_OPTIONS documentation", () => {
  it("ZONE_OPTIONS cause names useZones in table and pages", () => {
    const named = {
      tableEn: String(causeOf("en")).includes("`useZones`"),
      tableFr: String(causeOf("fr")).includes("`useZones`"),
      pageEn: sectionOf("docs/api/errors.md").includes("`useZones`"),
      pageFr: sectionOf("docs/fr/api/errors.md").includes("`useZones`"),
    };
    expect(named).toEqual({ tableEn: true, tableFr: true, pageEn: true, pageFr: true });
  });
});
