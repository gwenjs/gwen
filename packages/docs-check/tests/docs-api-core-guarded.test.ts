import { describe, expect, it } from "vitest";
import type { Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const API_EN = "docs/api/core.md";
const API_FR = "docs/fr/api/core.md";
const SECTION_MARKER = /^\s*<!--\s*docs-check:\s*guarded-section\s*-->\s*$/;

const SECTIONS = [
  "setupGwen(options)",
  "useEngine()",
  "engine.getCapacity()",
  "isEntityDormant(engine, id)",
  "engine.timeScale",
  "defineSystem(setup)",
  "useQuery(components)",
  "useComponentLookup(def)",
  "useActor(ActorDef)",
  "useActorQuery(def, query)",
  "usePrefab(PrefabDef)",
];
/** How many guarded ts fences each section holds, in page order. */
const FENCE_COUNTS = [2, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2];
/** The section heading each of the 20 guarded fences sits under, in page order. */
const FENCE_SECTIONS = FENCE_COUNTS.flatMap((count, index) =>
  Array.from({ length: count }, () => SECTIONS[index]),
);
/** The first fence of each of the 10 sections that document a signature (every section but `timeScale`). */
const SIGNATURE_FENCES = [0, 2, 4, 6, 9, 11, 13, 15, 16, 18];

const DISK = guardedPagesOnDisk();
const found = collectGuarded(DISK);
const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

function markdownOf(file: string): string {
  return DISK.find((page) => page.file === file)?.markdown ?? "";
}

/** The heading text above `line` in `file` (levels 3 and 4). */
function headingAbove(file: string, line: number): string | undefined {
  const heads = markdownOf(file)
    .split(/\r?\n/)
    .map((text, index) => ({ line: index + 1, title: /^#{3,4}\s+(.+)$/.exec(text)?.[1] }))
    .filter((head) => head.title !== undefined && head.line < line);
  return heads[heads.length - 1]?.title;
}

describe("api core guarded sections", () => {
  it("api core: the 11 marked sections of both pages hold 20 ts fences each", () => {
    for (const file of [API_EN, API_FR]) {
      const markers = markdownOf(file)
        .split(/\r?\n/)
        .filter((text) => SECTION_MARKER.test(text));
      expect({ file, markers: markers.length }).toEqual({ file, markers: 11 });
      const fences = fencesOf(file);
      expect({ file, count: fences.length }).toEqual({ file, count: 20 });
      expect({ file, sections: fences.map((fence) => headingAbove(file, fence.line)) }).toEqual({
        file,
        sections: FENCE_SECTIONS,
      });
    }
  });

  it("api core: the 20 guarded fences of each page are check or run with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(20);
    expect(tags(API_FR)).toHaveLength(20);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api core: the 40 guarded fences compile and the 10 signature fences import from core without declare", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(40);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    for (const file of [API_EN, API_FR]) {
      const signatures = SIGNATURE_FENCES.map((index) => fencesOf(file)[index]?.code ?? "");
      expect(signatures).toHaveLength(10);
      for (const code of signatures) {
        expect(code).toMatch(/import (?:type )?\{[^}]+\} from ["']@gwenjs\/core(?:\/[a-z-]+)*["']/);
        expect(code).not.toContain("declare ");
      }
    }
  });
});
