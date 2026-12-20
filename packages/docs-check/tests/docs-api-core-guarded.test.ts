import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const API_EN = "docs/api/core.md";
const API_FR = "docs/fr/api/core.md";
const SECTION_MARKER = /^\s*<!--\s*docs-check:\s*guarded-section\s*-->\s*$/;

const UC = "useComponent(def) / useComponent(entityId, def)";
const SECTIONS_BEFORE = ["setupGwen(options)", "useEngine()", "engine.getCapacity()"];
const SECTIONS_TAIL = [
  "defineActor(prefab, factory)",
  "useActor(ActorDef)",
  "useActorQuery(def, query)",
  "usePrefab(PrefabDef)",
  "placeActor(actorDef, options?)",
  "placePrefab(prefabDef, options?)",
  "placeGroup(options?)",
  "definePrefab(components, options?)",
  "defineLayout(factory)",
  "useLayout(layoutDef, options?)",
  "useEntityId(composable?)",
  "tryUseEntityId()",
  "useTransform()",
  "useTransform3D()",
  "useTween(options)",
  "useSequence(steps)",
  "loadGwenModule(variant)",
  "createEngine(options?)",
  "setupGwen(options?) {#node-setupgwen}",
];
const MIDDLE = [
  "isEntityDormant(engine, id)",
  "engine.timeScale",
  "defineSystem(setup)",
  "useQuery(components)",
  "useComponentLookup(def)",
];
/** The 28 guarded sections of each page, in page order: useComponent sits at a different place in each. */
const SECTIONS: Record<string, readonly string[]> = {
  [API_EN]: [...SECTIONS_BEFORE, ...MIDDLE, UC, ...SECTIONS_TAIL],
  [API_FR]: [
    ...SECTIONS_BEFORE,
    "isEntityDormant(engine, id)",
    "engine.timeScale",
    UC,
    "defineSystem(setup)",
    "useQuery(components)",
    "useComponentLookup(def)",
    ...SECTIONS_TAIL,
  ],
};
/** How many guarded ts fences each section holds, in page order. */
const FENCE_COUNTS: Record<string, readonly number[]> = {
  [API_EN]: [2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 1, 2, 2, 2, 1, 1, 2, 2, 2, 1, 5, 2, 2, 2, 2, 1, 1, 2],
  [API_FR]: [2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 1, 2, 2, 2, 1, 1, 2, 2, 2, 1, 5, 2, 2, 2, 2, 1, 1, 2],
};
/** The section heading each of the 52 guarded fences sits under, in page order. */
const fenceSections = (file: string): string[] =>
  (FENCE_COUNTS[file] ?? []).flatMap((count, index) =>
    Array.from({ length: count }, () => SECTIONS[file]?.[index] ?? ""),
  );
/** The first fence of each of the 27 sections that document a signature (every section but `timeScale`). */
const SIGNATURE_FENCES: Record<string, readonly number[]> = {
  [API_EN]: [
    0, 2, 4, 6, 9, 11, 13, 15, 17, 19, 20, 22, 24, 26, 27, 28, 30, 32, 34, 35, 40, 42, 44, 46, 48,
    49, 50,
  ],
  [API_FR]: [
    0, 2, 4, 6, 9, 11, 13, 15, 17, 19, 20, 22, 24, 26, 27, 28, 30, 32, 34, 35, 40, 42, 44, 46, 48,
    49, 50,
  ],
};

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
  it("api core: the 28 marked sections of both pages hold 52 ts fences each", () => {
    for (const file of [API_EN, API_FR]) {
      const markers = markdownOf(file)
        .split(/\r?\n/)
        .filter((text) => SECTION_MARKER.test(text));
      expect({ file, markers: markers.length }).toEqual({ file, markers: 28 });
      const fences = fencesOf(file);
      expect({ file, count: fences.length }).toEqual({ file, count: 52 });
      expect({ file, sections: fences.map((fence) => headingAbove(file, fence.line)) }).toEqual({
        file,
        sections: fenceSections(file),
      });
    }
  });

  it("api core: the 52 guarded fences of each page are check or run with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(52);
    expect(tags(API_FR)).toHaveLength(52);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api core: the 104 guarded fences compile and the 27 signature fences import from core without declare", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(104);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    for (const file of [API_EN, API_FR]) {
      const signatures = (SIGNATURE_FENCES[file] ?? []).map(
        (index) => fencesOf(file)[index]?.code ?? "",
      );
      expect(signatures).toHaveLength(27);
      for (const code of signatures) {
        expect(code).toMatch(/import (?:type )?\{[^}]+\} from ["']@gwenjs\/core(?:\/[a-z-]+)*["']/);
        expect(code).not.toContain("declare ");
      }
    }
  });

  it("api core: defineActor and the six layout sections hold 16 fences in the same order EN and FR", () => {
    const names = [
      "defineActor(prefab, factory)",
      "defineLayout(factory)",
      "useLayout(layoutDef, options?)",
      "useEntityId(composable?)",
      "tryUseEntityId()",
      "useTransform()",
      "useTransform3D()",
    ];
    const expected = [2, 2, 2, 1, 5, 2, 2].flatMap((count, index) =>
      Array.from({ length: count }, () => names[index]),
    );
    for (const file of [API_EN, API_FR]) {
      const sections = fencesOf(file)
        .map((fence) => headingAbove(file, fence.line))
        .filter((title) => names.includes(title ?? ""));
      expect({ file, sections }).toEqual({ file, sections: expected });
      expect({ file, layout: sections.filter((title) => title !== names[0]).length }).toEqual({
        file,
        layout: 14,
      });
    }
  });

  it("api core: the tryUseEntityId and defineActor sections name only core APIs", () => {
    for (const file of [API_EN, API_FR]) {
      const lines = markdownOf(file).split(/\r?\n/);
      const sectionFences = (title: string): Fence[] => {
        const start = lines.findIndex(
          (text) => text.startsWith(`#### ${title}`) || text.startsWith(`### ${title}`),
        );
        const end = lines.findIndex((text, index) => index > start && /^#{1,4}\s/.test(text));
        return extractFences(lines.slice(start, end === -1 ? undefined : end).join("\n"), file);
      };
      const entity = sectionFences("tryUseEntityId()");
      expect({ file, count: entity.length }).toEqual({ file, count: 5 });
      for (const fence of entity) {
        expect(fence.code).not.toMatch(
          /useHTML|renderer:canvas|SpriteHandle|@gwenjs\/renderer-html/,
        );
        const sources = [...fence.code.matchAll(/from ["']([^"']+)["']/g)].map((match) => match[1]);
        expect(sources.filter((source) => !(source ?? "").startsWith("@gwenjs/core"))).toEqual([]);
      }
      const signature = sectionFences("defineActor(prefab, factory)")[0]?.code ?? "";
      expect(signature).toMatch(/\bdefineActor\b/);
      expect(signature).not.toContain("DefineActorOptions");
    }
  });

  it("api core: the useTween signature fence uses the engine option and value types", () => {
    for (const file of [API_EN, API_FR]) {
      const signature = fencesOf(file).find(
        (fence) => headingAbove(file, fence.line) === "useTween(options)",
      );
      const code = signature?.code ?? "";
      expect(code).toContain("T extends TweenableValue");
      expect(code).toContain("TweenOptions<T>");
      expect(code).not.toContain("duration: number");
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
