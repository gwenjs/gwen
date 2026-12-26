/**
 * `@gwenjs/physics-core` has no sensor list of its own: a game uses `handle.onEnter` /
 * `handle.onExit`, or the hook `physics:sensor:changed`.
 * The entry test reads the source first, then the built file, which needs `pnpm build:ts`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import * as source from "../src/index";

const REMOVED = ["createSensorRegistry", "onSensorEnter", "onSensorExit"];
/** The removed names a page or a README can hold: the type has no runtime export. */
const NAMED = [...REMOVED, "SensorRegistry"];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const read = (file: string): string => readFileSync(path.join(root, file), "utf8");

const surface = (entry: object) => ({
  removed: REMOVED.filter((name) => name in entry),
  foot: "SENSOR_ID_FOOT" in entry ? entry.SENSOR_ID_FOOT : undefined,
});

const named = (text: string): string[] => NAMED.filter((name) => text.includes(name));

/** The page as two texts: the table under `heading`, and everything else. */
function split(text: string, heading: string): { rows: string[]; rest: string } {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  const after = lines.findIndex((line, index) => index > start && line.startsWith("##"));
  const end = after < 0 ? lines.length : after;
  if (start < 0) return { rows: [], rest: text };
  return {
    rows: lines.slice(start, end).filter((line) => line.startsWith("|")),
    rest: [...lines.slice(0, start), ...lines.slice(end)].join("\n"),
  };
}

const PAGES = [
  ["../../docs/api/physics-core.md", "### Behaviour changes"],
  ["../../docs/fr/api/physics-core.md", "### Changements de comportement"],
] as const;

describe("physics-core without the sensor list", () => {
  it("the entries drop the sensor names", async () => {
    const kept = { removed: [], foot: 0xf007 };
    expect(surface(source)).toEqual(kept);
    const built: object = await import(pathToFileURL(path.join(root, "dist/index.js")).href);
    expect(surface(built)).toEqual(kept);
  });

  it("the README drops them", () => {
    const readme = read("README.md");
    expect(readme).toContain("SENSOR_ID_FOOT");
    expect(named(readme)).toEqual([]);
  });

  it("the pages drop them", () => {
    for (const [file, heading] of PAGES) {
      const text = read(file);
      const { rows, rest } = split(text, heading);
      expect(named(rest), `${file} outside ${heading}`).toEqual([]);
      expect(text, file).not.toMatch(/sensor callbacks?|callbacks? de capteur/i);
      const removal = rows.filter((row) => named(row).length > 0).join("\n");
      expect(named(removal), `${file} under ${heading}`).toEqual(NAMED);
      for (const instead of ["handle.onEnter", "handle.onExit", "physics:sensor:changed"]) {
        expect(removal, `${file} replacement`).toContain(instead);
      }
    }
  });
});

describe("physics-core without the contact registry", () => {
  const DROPPED = ["createContactRegistry", "clearEngineContacts", "ContactRegistry"];
  const found = (text: string): string[] => DROPPED.filter((name) => text.includes(name));

  it("the entries drop the contact registry", async () => {
    const built: object = await import(pathToFileURL(path.join(root, "dist/index.js")).href);
    for (const entry of [source, built]) {
      const dropped = DROPPED.filter((name) => name in entry);
      expect({ dropped, foot: surface(entry).foot }).toEqual({ dropped: [], foot: 0xf007 });
    }
    // The type has no runtime export: only the text of the two entries shows it.
    for (const file of ["src/index.ts", "dist/index.d.ts"]) {
      expect(found(read(file)), file).toEqual([]);
    }
  });

  it("the README drops the contact registry", () => {
    const readme = read("README.md");
    expect(readme).toContain("onContact((other, contact)");
    expect(found(readme)).toEqual([]);
  });
});
