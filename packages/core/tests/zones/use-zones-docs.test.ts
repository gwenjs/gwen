import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), "utf8");

describe("ZONE_OPTIONS documentation", () => {
  it("ZONE_OPTIONS cause names useZones in table and pages", () => {
    const table = /"ZONE_OPTIONS"[^]*?useZones[^]*?"fr"[^]*?useZones[^]*?"ZONE_UNKNOWN"/;
    const page = /### CORE:ZONE_OPTIONS[^]*?useZones[^]*?### CORE:ZONE_UNKNOWN/;
    const found = [read("packages/core/errors.table.json"), read("docs/api/errors.md")];
    found.push(read("docs/fr/api/errors.md"));
    expect(found.map((text, i) => (i === 0 ? table : page).test(text))).toEqual([true, true, true]);
  });
});
