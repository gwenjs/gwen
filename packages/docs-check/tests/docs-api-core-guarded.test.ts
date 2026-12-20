import { CoreErrorCodes } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const API_EN = "docs/api/core.md";
const API_FR = "docs/fr/api/core.md";
const SECTION_MARKER = /^\s*<!--\s*docs-check:\s*guarded-section\s*-->\s*$/;

const UC = "useComponent(def) / useComponent(entityId, def)";
const SECTIONS_BEFORE = ["setupGwen(options)", "useEngine()", "engine.getCapacity()"];
const COMPONENTS = [
  "defineComponent(options)",
  "Types",
  "createLogger(tag, options?)",
  "CoreErrorCodes",
];
const SYSTEMS = [
  "defineSystem(setup)",
  "useQuery(components)",
  "useService(key)",
  "useWasmModule(name)",
  "useComponentLookup(def)",
  UC,
];
const ACTORS = [
  "defineActor(prefab, factory)",
  "useActor(ActorDef)",
  "useActorQuery(def, query)",
  "usePrefab(PrefabDef)",
  "placeActor(actorDef, options?)",
  "placePrefab(prefabDef, options?)",
  "placeGroup(options?)",
  "definePrefab(components, options?)",
];
const LAYOUT = [
  "defineLayout(factory)",
  "useLayout(layoutDef, options?)",
  "useEntityId(composable?)",
  "tryUseEntityId()",
  "useTransform()",
  "useTransform3D()",
];
const HOOKS = [
  "onStart(cb)",
  "onDestroy(cb)",
  "onUpdate(cb)",
  "onBeforeUpdate(cb)",
  "onAfterUpdate(cb)",
  "onRender(cb)",
];
const EVENTS = ["defineHooks(map)", "emit(event, payload)", "useHook(event, handler)"];
const SECTIONS_TAIL = [
  "useTween(options)",
  "useSequence(steps)",
  "loadGwenModule(variant)",
  "createEngine(options?)",
  "setupGwen(options?) {#node-setupgwen}",
];
const SCENES = [
  "defineScene(name, factory, options?)",
  "useSystem(plugin)",
  "onEnter(cb)",
  "onExit(cb)",
  "onPreload(cb)",
  "SceneOptions",
  "useScenes()",
];
const MIDDLE = ["isEntityDormant(engine, id)", "engine.timeScale"];
/** The 50 guarded sections of both pages, in page order: EN and FR share one order. */
const ORDER: readonly string[] = [
  ...SECTIONS_BEFORE,
  ...MIDDLE,
  ...COMPONENTS,
  ...SYSTEMS,
  ...ACTORS,
  ...HOOKS,
  ...EVENTS,
  ...LAYOUT,
  ...SCENES,
  ...SECTIONS_TAIL,
];
const SECTIONS: Record<string, readonly string[]> = { [API_EN]: ORDER, [API_FR]: ORDER };
/** How many guarded ts fences each section holds, in page order. */
const COUNTS: readonly number[] = [
  2, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 1, 1, 2, 1, 1, 2, 1, 1, 1, 2, 2, 2, 2,
  2, 1, 5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 2,
];
const FENCE_COUNTS: Record<string, readonly number[]> = { [API_EN]: COUNTS, [API_FR]: COUNTS };
/** The section heading each of the 89 guarded fences sits under, in page order. */
const fenceSections = (file: string): string[] =>
  (FENCE_COUNTS[file] ?? []).flatMap((count, index) =>
    Array.from({ length: count }, () => SECTIONS[file]?.[index] ?? ""),
  );
/** The index of the first fence of each of the 49 sections that document a signature (every section but `timeScale`). */
const SIGNATURES: readonly number[] = COUNTS.flatMap((_, index) =>
  ORDER[index] === "engine.timeScale" ? [] : [COUNTS.slice(0, index).reduce((a, b) => a + b, 0)],
);
const SIGNATURE_FENCES: Record<string, readonly number[]> = {
  [API_EN]: SIGNATURES,
  [API_FR]: SIGNATURES,
};
/** The core subpath each of the 22 sections added here imports its symbol from. */
const SUBPATH: Record<string, string> = {
  "defineComponent(options)": "@gwenjs/core",
  Types: "@gwenjs/core",
  "createLogger(tag, options?)": "@gwenjs/core",
  CoreErrorCodes: "@gwenjs/core",
  "useService(key)": "@gwenjs/core/system",
  "useWasmModule(name)": "@gwenjs/core/system",
  "onStart(cb)": "@gwenjs/core/actor",
  "onDestroy(cb)": "@gwenjs/core/actor",
  "onUpdate(cb)": "@gwenjs/core/system",
  "onBeforeUpdate(cb)": "@gwenjs/core/system",
  "onAfterUpdate(cb)": "@gwenjs/core/system",
  "onRender(cb)": "@gwenjs/core/system",
  "defineHooks(map)": "@gwenjs/core",
  "emit(event, payload)": "@gwenjs/core",
  "useHook(event, handler)": "@gwenjs/core",
  "defineScene(name, factory, options?)": "@gwenjs/core/scene",
  "useSystem(plugin)": "@gwenjs/core/scene",
  "onEnter(cb)": "@gwenjs/core/scene",
  "onExit(cb)": "@gwenjs/core/scene",
  "onPreload(cb)": "@gwenjs/core/scene",
  SceneOptions: "@gwenjs/core/scene",
  "useScenes()": "@gwenjs/core/scene",
};
/** The symbol each of those sections documents. */
const SYMBOL = (title: string): string => title.replace(/\(.*$/, "");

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
  it("api core: the 50 marked sections of both pages hold 89 ts fences each", () => {
    for (const file of [API_EN, API_FR]) {
      const markers = markdownOf(file)
        .split(/\r?\n/)
        .filter((text) => SECTION_MARKER.test(text));
      expect({ file, markers: markers.length }).toEqual({ file, markers: 50 });
      const fences = fencesOf(file);
      expect({ file, count: fences.length }).toEqual({ file, count: 89 });
      expect({ file, sections: fences.map((fence) => headingAbove(file, fence.line)) }).toEqual({
        file,
        sections: fenceSections(file),
      });
    }
  });

  it("api core: the 89 guarded fences of each page are check or run with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(89);
    expect(tags(API_FR)).toHaveLength(89);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api core: the 178 guarded fences compile", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(178);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("api core: the 49 signature fences of each page import from their core subpath without declare", () => {
    for (const file of [API_EN, API_FR]) {
      const indexes = SIGNATURE_FENCES[file] ?? [];
      expect(indexes).toHaveLength(49);
      const sections = new Set(SECTIONS[file]);
      sections.delete("engine.timeScale");
      expect({
        file,
        titles: indexes.map((index) => fenceSections(file)[index]),
      }).toEqual({ file, titles: [...sections] });
      for (const index of indexes) {
        const title = fenceSections(file)[index] ?? "";
        const code = fencesOf(file)[index]?.code ?? "";
        expect(code).toMatch(/import (?:type )?\{[^}]+\} from ["']@gwenjs\/core(?:\/[a-z-]+)*["']/);
        expect(code).not.toContain("declare ");
        const subpath = SUBPATH[title];
        if (subpath !== undefined) {
          const imports = [
            ...code.matchAll(/import (?:type )?\{([^}]+)\} from ["']([^"']+)["']/g),
          ].map((match) => ({ names: match[1] ?? "", from: match[2] }));
          const own = imports.find((entry) =>
            new RegExp(`\\b${SYMBOL(title)}\\b`).test(entry.names),
          );
          expect({ file, title, from: own?.from }).toEqual({ file, title, from: subpath });
        }
      }
    }
  });

  it("api core: the lifecycle hook and event sections hold the same fence counts in the same order EN and FR", () => {
    const names = [...HOOKS, ...EVENTS];
    const expected = [1, 1, 2, 1, 1, 1, 2, 2, 2].flatMap((count, index) =>
      Array.from({ length: count }, () => names[index]),
    );
    expect(expected).toHaveLength(13);
    for (const file of [API_EN, API_FR]) {
      const sections = fencesOf(file)
        .map((fence) => headingAbove(file, fence.line))
        .filter((title) => names.includes(title ?? ""));
      expect({ file, sections }).toEqual({ file, sections: expected });
      expect({
        file,
        hooks: sections.filter((title) => HOOKS.includes(title ?? "")).length,
      }).toEqual({ file, hooks: 7 });
      expect({
        file,
        events: sections.filter((title) => EVENTS.includes(title ?? "")).length,
      }).toEqual({ file, events: 6 });
    }
    const order = (file: string): string[] =>
      (markdownOf(file).match(/^#{3,4} .+$/gm) ?? [])
        .map((head) => head.replace(/^#+ /, ""))
        .filter((title) => title.includes("("));
    const sequence = (file: string): string[] =>
      order(file).filter((title) => names.includes(title));
    expect(sequence(API_EN)).toEqual(names);
    expect(sequence(API_FR)).toEqual(names);
    const between = (file: string): string[] =>
      order(file).slice(
        order(file).indexOf("onStart(cb)"),
        order(file).indexOf("defineLayout(factory)"),
      );
    expect(between(API_FR)).toEqual(between(API_EN));
  });

  it("api core: the CoreErrorCodes fences name only keys of the engine const object", () => {
    const keys = new Set(Object.keys(CoreErrorCodes));
    expect(keys.size).toBeGreaterThan(50);
    for (const file of [API_EN, API_FR]) {
      const fences = fencesOf(file).filter(
        (fence) => headingAbove(file, fence.line) === "CoreErrorCodes",
      );
      expect({ file, count: fences.length }).toEqual({ file, count: 1 });
      for (const fence of fences) {
        expect(fence.code).not.toMatch(/\benum\b/);
        const names = [...fence.code.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)].map(
          (match) => match[0],
        );
        expect({ file, named: names.length > 0 }).toEqual({ file, named: true });
        expect({ file, unknown: names.filter((name) => !keys.has(name)) }).toEqual({
          file,
          unknown: [],
        });
        for (const key of keys) {
          expect(fence.code).not.toMatch(new RegExp(`["']${key}["']`));
        }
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
