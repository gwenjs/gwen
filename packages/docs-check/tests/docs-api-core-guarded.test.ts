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
  "placeActor(actorDef, options?)",
  "placePrefab(prefabDef, options?)",
  "placeGroup(options?)",
  "definePrefab(components, options?)",
];
/** How many guarded ts fences each section holds, in page order. */
const FENCE_COUNTS = [2, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 1, 1, 2];
/** The section heading each of the 26 guarded fences sits under, in page order. */
const FENCE_SECTIONS = FENCE_COUNTS.flatMap((count, index) =>
  Array.from({ length: count }, () => SECTIONS[index]),
);
/** The first fence of each of the 14 sections that document a signature (every section but `timeScale`). */
const SIGNATURE_FENCES = [0, 2, 4, 6, 9, 11, 13, 15, 16, 18, 20, 22, 23, 24];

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
  it("api core: the 15 marked sections of both pages hold 26 ts fences each", () => {
    for (const file of [API_EN, API_FR]) {
      const markers = markdownOf(file)
        .split(/\r?\n/)
        .filter((text) => SECTION_MARKER.test(text));
      expect({ file, markers: markers.length }).toEqual({ file, markers: 15 });
      const fences = fencesOf(file);
      expect({ file, count: fences.length }).toEqual({ file, count: 26 });
      expect({ file, sections: fences.map((fence) => headingAbove(file, fence.line)) }).toEqual({
        file,
        sections: FENCE_SECTIONS,
      });
    }
  });

  it("api core: the 26 guarded fences of each page are check or run with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(26);
    expect(tags(API_FR)).toHaveLength(26);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api core: the 52 guarded fences compile and the 14 signature fences import from core without declare", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(52);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    for (const file of [API_EN, API_FR]) {
      const signatures = SIGNATURE_FENCES.map((index) => fencesOf(file)[index]?.code ?? "");
      expect(signatures).toHaveLength(14);
      for (const code of signatures) {
        expect(code).toMatch(/import (?:type )?\{[^}]+\} from ["']@gwenjs\/core(?:\/[a-z-]+)*["']/);
        expect(code).not.toContain("declare ");
      }
    }
  });

  it("api core: the placeGroup section states the engine signature, one PlaceHandle and the layout throw", () => {
    for (const file of [API_EN, API_FR]) {
      const lines = markdownOf(file).split(/\r?\n/);
      const start = lines.findIndex((text) => /^#{3,4}\s+placeGroup\(/.test(text));
      expect({ file, heading: lines[start]?.replace(/^#+\s+/, "") }).toEqual({
        file,
        heading: "placeGroup(options?)",
      });
      const end = lines.findIndex((text, index) => index > start && /^#{1,4}\s/.test(text));
      const section = lines.slice(start, end === -1 ? undefined : end).join("\n");
      expect(section).toContain(
        'placeGroup(options?: Omit<PlaceOptions<unknown>, "props">): PlaceHandle<void>',
      );
      expect(section).toMatch(/\*\*(?:Returns|Retourne):\*\*\s+`PlaceHandle<void>`/);
      expect(section).toContain("CORE:OUTSIDE_LAYOUT_CONTEXT");
      expect(section).not.toContain("Entity[]");
      expect(section).not.toContain("ActorDef");
      expect(section).not.toContain("| actors |");
    }
  });
});
