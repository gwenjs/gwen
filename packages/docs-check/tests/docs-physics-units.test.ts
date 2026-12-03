/**
 * physics2d takes and returns world units. The pages state it, the errors page
 * documents the four codes of the unit contract, and it cites the real lines of `world.rs`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const WORLD_RS = "crates/gwen-core/src/physics2d/world.rs";

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text of one `### ` section: from its heading to the next `### ` or `## ` heading. */
function section(page: string, head: string): string {
  const start = page.indexOf(head);
  if (start === -1) return "";
  const rest = page.slice(start + head.length);
  const end = rest.search(/\n##+ /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** One line that names `pixelsPerMeter`, its default 50 and the word default. */
const DEFAULT_PPM_LINE = /^(?=.*pixelsPerMeter)(?=.*\b50\b)(?=.*(default|défaut)).*$/im;

const ERRORS_PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];

const UNIT_CODES: readonly (readonly [string, string])[] = [
  ["PHYSICS2D:INVALID_LENGTH_UNIT", "physics2d-invalid-length-unit"],
  ["PHYSICS2D:INVALID_OPTION", "physics2d-invalid-option"],
  ["PHYSICS2D:SUSPECT_COLLIDER_SIZE", "physics2d-suspect-collider-size"],
  ["PHYSICS2D:SUSPECT_GRAVITY", "physics2d-suspect-gravity"],
];

/** 1-based lines of `world.rs` that return `StaleBodyHandle`, read at run time. */
function staleBodyHandleLines(): number[] {
  const lines = readFileSync(path.join(repoRoot, WORLD_RS), "utf8").split("\n");
  const found: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.includes("Physics2DError::StaleBodyHandle")) found.push(index + 1);
  }
  return found;
}

describe("physics2d unit docs", () => {
  it.each(ERRORS_PAGES)(
    "errors page %s documents PHYSICS2D:INVALID_LENGTH_UNIT, INVALID_OPTION, SUSPECT_COLLIDER_SIZE and SUSPECT_GRAVITY with a Cause and a Fix",
    (rel) => {
      const page = pageText(rel);
      for (const [code, anchor] of UNIT_CODES) {
        const head = `### ${code} {#${anchor}}`;
        expect(page, `${rel} lacks the section ${code}`).toContain(head);
        const body = section(page, head);
        expect(body, `${code} has no Cause`).toContain("Cause. ");
        expect(body, `${code} has no Fix`).toContain("Fix. ");
      }
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s cites world.rs lines where StaleBodyHandle is returned",
    (rel) => {
      const expected = staleBodyHandleLines();
      expect(expected).toHaveLength(2);
      const body = section(
        pageText(rel),
        "### PHYSICS2D:STALE_BODY_HANDLE {#physics2d-stale-body-handle}",
      );
      const cited = [...body.matchAll(/physics2d\/world\.rs:(\d+)/g)].flatMap((match) =>
        match[1] === undefined ? [] : [Number(match[1])],
      );
      expect(cited).toEqual(expected);
    },
  );

  it.each(["docs/api/physics2d.md", "docs/fr/api/physics2d.md"])(
    "physics2d api page %s states world units, pixelsPerMeter 50, gravity 490.5, speed cap 20000 and suspectWarnings",
    (rel) => {
      const page = pageText(rel);
      const worldUnits = rel.startsWith("docs/fr/") ? /unités (du )?monde/ : /world units/;
      expect(page).toMatch(worldUnits);
      expect(page).toMatch(DEFAULT_PPM_LINE);
      expect(page).toContain("490.5");
      expect(page).toMatch(/\b20[\s,]?000\b/);
      expect(page).toContain("suspectWarnings");
    },
  );

  it.each(["docs/physics/physics2d-composables.md", "docs/fr/physics/physics2d-composables.md"])(
    "physics2d composables page %s states world units, pixelsPerMeter 50 and the one-metre default of 25 units",
    (rel) => {
      const page = pageText(rel);
      const worldUnits = rel.startsWith("docs/fr/") ? /unités (du )?monde/ : /world units/;
      expect(page).toMatch(worldUnits);
      expect(page).toMatch(DEFAULT_PPM_LINE);
      expect(page).toMatch(/\b25\b[^\n]*(unit|unité)|(unit|unité)[^\n]*\b25\b/);
    },
  );
});
