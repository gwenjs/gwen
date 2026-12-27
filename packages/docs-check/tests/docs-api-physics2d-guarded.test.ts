import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import type { GuidePage } from "../src/guide-fences.js";
import { checkFences } from "../src/snippets.js";

const EN_FILE = "docs/api/physics2d.md";
const FR_FILE = "docs/fr/api/physics2d.md";
const FILES = [EN_FILE, FR_FILE];
// A title below keeps its base name: the count is 44 since the layer section left.
const FENCES_PER_PAGE = 44;
const GROUNDED_CALL = "createPlatformerGroundedSystem({ physics, sensorId: foot.colliderId })";
const FILTER_ALIAS = 'type QueryFilter = NonNullable<Parameters<Physics2DAPI["queryRadius"]>[3]>';

const PAGES = guardedPagesOnDisk().filter((entry) => FILES.includes(entry.file));

function page(file: string): GuidePage {
  const found = PAGES.find((entry) => entry.file === file);
  if (found === undefined) throw new Error(`${file} is not on disk`);
  return found;
}

function fencesOf(pages: readonly GuidePage[], file: string): Fence[] {
  return collectGuarded(pages).fences.filter((fence) => fence.file === file);
}

/** The compile failures of the guarded fences of `file`, among `pages`. */
function failuresOf(pages: readonly GuidePage[], file: string): string[] {
  return checkFences(fencesOf(pages, file)).map((failure) => failure.message);
}

/** `pages` with `from` replaced by `to` in `file`; `from` must occur once, so the edit is real. */
function mutated(file: string, from: string, to: string): GuidePage[] {
  const target = page(file);
  expect({ file, occurrences: target.markdown.split(from).length - 1 }).toEqual({
    file,
    occurrences: 1,
  });
  return PAGES.map((entry) =>
    entry.file === file ? { file, markdown: target.markdown.replace(from, to) } : entry,
  );
}

describe("guarded physics2d API pages, whole page", () => {
  it("the physics2d pages carry the page marker and no section marker", () => {
    expect([...collectGuarded(PAGES).pages].sort()).toEqual(FILES);
    for (const file of FILES) {
      const markers = page(file).markdown.match(/docs-check: guarded/g)?.length ?? 0;
      expect({ file, markers }).toEqual({ file, markers: 0 });
    }
    const problems = collectGuarded(PAGES).problems.filter((text) =>
      FILES.some((file) => text.startsWith(file)),
    );
    expect(problems).toEqual([]);
  });

  it("the physics2d pages guard 46 check fences each with the same tags", () => {
    const tags = (file: string): (Fence["tag"] | undefined)[] =>
      fencesOf(PAGES, file).map((fence) => fence.tag);
    for (const file of FILES) {
      expect({ file, tags: tags(file) }).toEqual({
        file,
        tags: Array.from({ length: FENCES_PER_PAGE }, () => "check"),
      });
    }
    expect(tags(FR_FILE)).toEqual(tags(EN_FILE));
    // Each point collider has one checked signature and one checked example.
    const names = ["usePolygonCollider", "usePolylineCollider"];
    for (const file of FILES) {
      const codes = fencesOf(PAGES, file).map((fence) => fence.code);
      const holding = (words: string) => codes.filter((code) => code.includes(words)).length;
      const counts = names.map((name) => [holding(`= ${name};`), holding(`${name}({`)]);
      expect({ file, counts }).toEqual({
        file,
        counts: [
          [1, 1],
          [1, 1],
        ],
      });
    }
  });

  it("every guarded physics2d fence compiles", () => {
    for (const file of FILES) {
      const fences = fencesOf(PAGES, file);
      expect({ file, count: fences.length }).toEqual({ file, count: FENCES_PER_PAGE });
      expect(failuresOf(PAGES, file)).toEqual([]);
    }
  });

  it("the physics2d pages name no type the package does not export", () => {
    for (const file of FILES) {
      const text = page(file).markdown;
      expect({ file, opts: text.includes("QueryFilterOpts") }).toEqual({ file, opts: false });
      const alias = fencesOf(PAGES, file).filter((fence) => fence.code.includes(FILTER_ALIAS));
      expect({ file, aliasFences: alias.length }).toEqual({ file, aliasFences: 1 });
      expect(alias[0]?.code).toMatch(
        /import type \{[^}]*\bPhysics2DAPI\b[^}]*\} from "@gwenjs\/physics2d"/,
      );
      expect(text).toMatch(/^### QueryFilter$/m);
    }
  });

  it("a drifted name in the grounded system fence fails on both pages", () => {
    for (const file of FILES) {
      const holder = fencesOf(PAGES, file).filter((fence) => fence.code.includes(GROUNDED_CALL));
      expect({ file, fences: holder.length }).toEqual({ file, fences: 1 });
      expect(failuresOf(PAGES, file)).toEqual([]);
      const drifted = mutated(
        file,
        GROUNDED_CALL,
        "createPlatformerGroundedSystems({ physics, sensorId: foot.colliderId })",
      );
      const failures = failuresOf(drifted, file);
      expect({ file, failed: failures.length > 0 }).toEqual({ file, failed: true });
    }
  });
});
