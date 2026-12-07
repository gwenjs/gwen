/**
 * physics2d takes and returns world units. The pages state it, the errors page
 * documents the four codes of the unit contract, and it cites `world.rs` by symbol.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRustPin } from "../src/rust-pin.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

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

const INVALID_POSITION_MESSAGE =
  "physics2d teleport field x is NaN; it must be finite and within ±MAX_WORLD_EXTENT";

/** A cite by symbol, `path#Symbol`: it survives a moved line. */
const SYMBOL_CITE = /`((?:packages|crates)\/[\w./-]+)#(\w+)`/g;
/** A cite by line, `path:12` or `path:12-20`. The physics2d block pins none. */
const LINE_CITE = /`(?:packages|crates)\/[\w./-]+:\d+(?:-\d+)?`/g;

/**
 * True when `source` declares `symbol` on a line that is not a comment: after a declaration
 * keyword (`function`, `const`, `fn`, `struct`, ...), as an object key (`Symbol:`) or, in a Rust
 * file, as an enum variant (`Symbol {`, `Symbol(`, `Symbol,`). A line that starts a comment does
 * not count, and a TypeScript call (`symbol(`) is not a declaration.
 */
function declares(file: string, source: string, symbol: string): boolean {
  const keyword = new RegExp(
    `\\b(?:function|const|let|class|interface|type|enum|fn|struct)\\s+${symbol}\\b`,
  );
  const tail = file.endsWith(".rs") ? "(?::|\\{|\\(|,)" : ":";
  const member = new RegExp(`^\\s*${symbol}\\s*${tail}`);
  return source
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .some((line) => keyword.test(line) || member.test(line));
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
    "errors page %s cites add_box_collider and add_ball_collider by symbol",
    (rel) => {
      const body = section(
        pageText(rel),
        "### PHYSICS2D:STALE_BODY_HANDLE {#physics2d-stale-body-handle}",
      );
      expect(body).toContain("physics2d/world.rs#add_box_collider");
      expect(body).toContain("physics2d/world.rs#add_ball_collider");
      expect(body).not.toMatch(/world\.rs:\d+/);
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s documents PHYSICS2D:INVALID_POSITION with its limit, its message and a Fix",
    (rel) => {
      const head = "### PHYSICS2D:INVALID_POSITION {#physics2d-invalid-position}";
      const page = pageText(rel);
      expect(page, `${rel} lacks the section PHYSICS2D:INVALID_POSITION`).toContain(head);
      const body = section(page, head);
      expect(body).toContain("Cause. ");
      expect(body).toContain("Fix. ");
      expect(body).toContain("1e7");
      expect(body).toContain(INVALID_POSITION_MESSAGE);
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s names the teleport of a body handle among the callers of PHYSICS2D:INVALID_POSITION",
    (rel) => {
      const head = "### PHYSICS2D:INVALID_POSITION {#physics2d-invalid-position}";
      const body = section(pageText(rel), head);
      expect(body, `${rel} lacks the section PHYSICS2D:INVALID_POSITION`).not.toBe("");
      expect(body).toContain("`teleportBody(entityId, x, y)`");
      expect(body).toContain("`teleport(x, y)`");
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s documents PHYSICS2D:TRANSFORM_OWNED_BY_BODY with its three body kinds, its fixes and a Cause",
    (rel) => {
      const head = "### PHYSICS2D:TRANSFORM_OWNED_BY_BODY {#physics2d-transform-owned-by-body}";
      const page = pageText(rel);
      expect(page, `${rel} lacks the section PHYSICS2D:TRANSFORM_OWNED_BY_BODY`).toContain(head);
      const body = section(page, head);
      expect(body).toContain("Cause. ");
      expect(body).toContain("Fix. ");
      for (const kind of ["dynamic", "kinematic", "fixed"]) expect(body).toContain(`\`${kind}\``);
      for (const write of ["setPosition", "translate", "teleport", "rotateTo", "rotate"])
        expect(body).toContain(`\`${write}\``);
      expect(body).toContain("rotation");
      expect(body).toContain("`teleport(x, y)`");
      expect(body).toContain("`moveTo(x, y)`");
      expect(body).toContain("`suspectWarnings: false`");
      expect(body).toContain("`packages/physics2d/src/plugin/index.ts#warnTransformOwned`");
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s cites physics2d sources by file#symbol, no line",
    (rel) => {
      const page = pageText(rel);
      const start = page.indexOf("## @gwenjs/physics2d");
      const block = page.slice(start, page.indexOf("## @gwenjs/physics3d"));
      const cites = [...block.matchAll(SYMBOL_CITE)];
      // Positive control: the block carries cites, so the checks below cannot pass on nothing.
      expect(cites.length, `${rel} has no file#symbol cite`).toBeGreaterThanOrEqual(17);
      const byLine = [...block.matchAll(LINE_CITE)].map(([cite]) => cite);
      expect(byLine).toEqual([]);
      const gone = cites.filter(([, file, symbol]) => {
        const relPath = file ?? "";
        const name = symbol ?? "";
        if (relPath.endsWith(".rs")) {
          const pin = findRustPin({
            dir: path.join(repoRoot, path.dirname(relPath)),
            symbol: name,
          });
          return pin.count === 0;
        }
        const source = readFileSync(path.join(repoRoot, relPath), "utf8");
        return !declares(relPath, source, name);
      });
      expect(gone.map(([cite]) => cite)).toEqual([]);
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
