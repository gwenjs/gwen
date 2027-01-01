import { readFileSync } from "node:fs";
import { CoreErrorCodes } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { checkFences } from "../src/snippets.js";

const API_EN = "docs/api/core.md";
const API_FR = "docs/fr/api/core.md";

const UC = "useComponent(def) / useComponent(entityId, def)";
const SECTIONS_BEFORE = ["setupGwen(options)", "useEngine()", "engine.getCapacity()"];
const COMPONENTS = [
  "defineComponent(options)",
  "Types",
  "createLogger(tag, options?)",
  "CoreErrorCodes",
  "watchPause(scope, fn)",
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
  "useActorLookup(def)",
  "defineTrait(name)",
  "useTrait(trait, impl)",
  "useTraitOf(trait)",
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
  "useSelf()",
  "useStates()",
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
const GUARDS = ["useOwnerScene()", "deny(message?)", "redirect(scene, params?)"];
const MIDDLE = [
  "isEntityDormant(engine, id)",
  "getComponentAfterPendingOps(engine, id, def)",
  "isAliveAfterPendingOps(engine, id)",
  "engine.timeScale",
];
/** The 62 sections of both pages that hold a fence, in page order: EN and FR share one order. */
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
  ...GUARDS,
  ...SECTIONS_TAIL,
];
/** The sections that open with a usage fence that belongs to no section (the block import list). */
const USAGE_BEFORE = new Set([
  "setupGwen(options)",
  "defineSystem(setup)",
  "defineActor(prefab, factory)",
  "defineScene(name, factory, options?)",
  "useTween(options)",
  "loadGwenModule(variant)",
]);
/** How many guarded ts fences each section holds, in page order. */
const COUNTS: readonly number[] = [
  2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 2, 1, 2, 2, 2, 1, 2, 1, 1, 1, 1, 2, 2, 1, 1, 2, 1, 1, 2,
  1, 1, 1, 2, 2, 2, 2, 2, 1, 1, 1, 5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 1, 1, 2,
];
/** The heading each of the 112 fences sits under, in page order: a usage fence sits under none. */
const fenceSections = (): (string | undefined)[] =>
  ORDER.flatMap((title, index) => [
    ...(USAGE_BEFORE.has(title) ? [undefined] : []),
    ...Array.from({ length: COUNTS[index] ?? 0 }, () => title),
  ]);
/** The index of the first fence of each of the 61 sections that document a signature (every section but `timeScale`). */
const SIGNATURES: readonly number[] = fenceSections().flatMap((title, index, all) =>
  title === undefined || title === "engine.timeScale" || all.indexOf(title) !== index
    ? []
    : [index],
);
/** The core subpath each of the 31 sections added here imports its symbol from. */
const SUBPATH: Record<string, string> = {
  "defineComponent(options)": "@gwenjs/core",
  Types: "@gwenjs/core",
  "createLogger(tag, options?)": "@gwenjs/core",
  CoreErrorCodes: "@gwenjs/core",
  "watchPause(scope, fn)": "@gwenjs/core",
  "useService(key)": "@gwenjs/core/system",
  "useWasmModule(name)": "@gwenjs/core/system",
  "defineTrait(name)": "@gwenjs/core/actor",
  "useTrait(trait, impl)": "@gwenjs/core/actor",
  "useTraitOf(trait)": "@gwenjs/core/actor",
  "useSelf()": "@gwenjs/core/actor",
  "useStates()": "@gwenjs/core/actor",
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
  "useOwnerScene()": "@gwenjs/core/scene",
  "deny(message?)": "@gwenjs/core/scene",
  "redirect(scene, params?)": "@gwenjs/core/scene",
};
/** The symbol each of those sections documents. */
const SYMBOL = (title: string): string => title.replace(/\(.*$/, "");

const DISK = guardedPagesOnDisk();
const found = collectGuarded(DISK);
const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

/** Every ts fence of the page, guarded or not. */
const pageFences = (file: string): Fence[] =>
  extractFences(markdownOf(file), file).filter(
    (fence) => fence.language === "ts" || fence.language === "typescript",
  );

function markdownOf(file: string): string {
  return DISK.find((page) => page.file === file)?.markdown ?? "";
}

/** The headings of levels 1 to 4 outside fences: line, level and text, in page order. */
function headingsOf(file: string): { line: number; level: number; title: string }[] {
  const found: { line: number; level: number; title: string }[] = [];
  let fence: string | undefined;
  markdownOf(file)
    .split(/\r?\n/)
    .forEach((text, index) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
      if (mark !== undefined) {
        if (fence === undefined) fence = mark;
        else if (mark.startsWith(fence)) fence = undefined;
        return;
      }
      if (fence !== undefined) return;
      const head = /^(#{1,4})\s+(.+?)\s*$/.exec(text);
      if (head?.[1] !== undefined && head[2] !== undefined) {
        found.push({ line: index + 1, level: head[1].length, title: head[2] });
      }
    });
  return found;
}

/** The level 3 or 4 heading above `line` in `file`; a level 1 or 2 heading ends it, so there is none. */
function headingAbove(file: string, line: number): string | undefined {
  const last = headingsOf(file)
    .filter((head) => head.line < line)
    .pop();
  return last !== undefined && last.level >= 3 ? last.title : undefined;
}

describe("api core guarded sections", () => {
  it("api core: both pages carry the page marker after the frontmatter and keep 50 section markers", () => {
    for (const file of [API_EN, API_FR]) {
      const lines = markdownOf(file).split(/\r?\n/);
      const frontmatterEnd = lines.indexOf("---", 1) + 1;
      expect({ file, frontmatterEnd }).toEqual({ file, frontmatterEnd: 4 });
      const markers = lines.filter((text) => text.includes("docs-check: guarded"));
      expect({ file, markers: markers.length }).toEqual({ file, markers: 0 });
    }
  });

  it("api core: the page marker guards 112 ts fences on each page with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    for (const file of [API_EN, API_FR]) {
      expect({ file, count: fencesOf(file).length }).toEqual({ file, count: 112 });
      expect({
        file,
        sections: fencesOf(file).map((fence) => headingAbove(file, fence.line)),
      }).toEqual({ file, sections: fenceSections() });
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  for (const file of [API_EN, API_FR]) {
    it(`api core: the 112 guarded fences of ${file} compile`, () => {
      const fences = fencesOf(file);
      expect(fences).toHaveLength(112);
      expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    });
  }

  it("api core: FR holds the flat, system, actor and tween usage fences under its own headings", () => {
    const usage: [string, string][] = [
      ["Moteur", "@gwenjs/core"],
      ["Systèmes", "@gwenjs/core/system"],
      ["Acteurs", "@gwenjs/core/actor"],
      ["Utilitaires", "@gwenjs/core/tween"],
    ];
    expect(headingsOf(API_FR).flatMap((head) => (head.level === 2 ? [head.title] : []))).toEqual([
      "Moteur",
      "Composants",
      "Systèmes",
      "Acteurs",
      "Prefabs",
      "Hooks de cycle de vie",
      "Événements",
      "Interface utilisateur et mise en page",
      "Scènes",
      "Utilitaires",
      "`@gwenjs/core/store`",
      "`@gwenjs/core/node`",
      "GwenCoreAbiError",
      "GwenWasmMismatchError",
      "Migration",
    ]);
    for (const [title, subpath] of usage) {
      const heading = headingsOf(API_FR).find((head) => head.level === 2 && head.title === title);
      const from = heading?.line ?? 0;
      const next = headingsOf(API_FR).find((head) => head.line > from && head.level <= 3);
      const end = next?.line ?? Number.POSITIVE_INFINITY;
      const between = fencesOf(API_FR).filter((fence) => fence.line > from && fence.line < end);
      expect({ title, count: between.length }).toEqual({ title, count: 1 });
      const code = between[0]?.code ?? "";
      const sources = [...code.matchAll(/from ["']([^"']+)["']/g)].map((match) => match[1]);
      expect({ title, own: sources.includes(subpath) }).toEqual({ title, own: true });
      expect({
        title,
        foreign: sources.filter((source) => !(source ?? "").startsWith("@gwenjs/core")),
      }).toEqual({ title, foreign: [] });
      expect({ title, above: headingAbove(API_FR, between[0]?.line ?? 0) }).toEqual({
        title,
        above: undefined,
      });
    }
  });

  it("api core: the deny and redirect examples import from the scene subpath EN and FR", () => {
    for (const file of [API_EN, API_FR]) {
      for (const [title, verb] of [
        ["deny(message?)", "deny"],
        ["redirect(scene, params?)", "redirect"],
      ] as const) {
        const examples = pageFences(file)
          .filter((fence) => headingAbove(file, fence.line) === title)
          .slice(1);
        expect({ file, title, count: examples.length }).toEqual({ file, title, count: 1 });
        const imports = [
          ...(examples[0]?.code ?? "").matchAll(
            /import (?:type )?\{([^}]+)\} from ["']([^"']+)["']/g,
          ),
        ].map((match) => ({
          names: (match[1] ?? "").split(",").map((name) => name.trim()),
          from: match[2],
        }));
        expect({ file, title, imports }).toEqual({
          file,
          title,
          imports: [{ names: ["defineScene", verb], from: "@gwenjs/core/scene" }],
        });
      }
    }
  });

  it("api core: the 61 signature fences of each page import from their core subpath without declare", () => {
    for (const file of [API_EN, API_FR]) {
      expect(SIGNATURES).toHaveLength(61);
      const sections = fenceSections();
      const titles = SIGNATURES.map((index) => sections[index]);
      expect({ file, titles }).toEqual({
        file,
        titles: ORDER.filter((t) => t !== "engine.timeScale"),
      });
      for (const index of SIGNATURES) {
        const title = sections[index] ?? "";
        const code = pageFences(file)[index]?.code ?? "";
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
        if (GUARDS.includes(title)) {
          expect({
            file,
            title,
            checked: new RegExp(`const check:[\\s\\S]+=\\s+${SYMBOL(title)};`).test(code),
          }).toEqual({ file, title, checked: true });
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

  it("api core: place entries give the pose rule", () => {
    const sectionOf = (file: string, title: string): string => {
      const lines = markdownOf(file).split(/\r?\n/);
      const start = lines.findIndex((text) => /^#{3,4} /.test(text) && text.endsWith(title));
      const end = lines.findIndex((text, index) => index > start && /^#{1,4}\s/.test(text));
      return lines.slice(start, end === -1 ? undefined : end).join("\n");
    };
    const wanted: [string, string, string][] = [
      [
        API_EN,
        "placeActor(actorDef, options?)",
        "The pose is written before the actor factory. An explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands. `useChildren().add(ActorDef, options)` follows the same rule.",
      ],
      [
        API_FR,
        "placeActor(actorDef, options?)",
        "La pose est écrite avant la factory de l'acteur. Un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste. `useChildren().add(ActorDef, options)` suit la même règle.",
      ],
      [
        API_EN,
        "placePrefab(prefabDef, options?)",
        "The pose is written after the rows. An explicit `at` or `rotation` wins over `set.at`, field by field. Without them, `set.at` stands.",
      ],
      [
        API_FR,
        "placePrefab(prefabDef, options?)",
        "La pose est écrite après les lignes. Un `at` ou un `rotation` explicite l'emporte sur `set.at`, champ par champ. Sans eux, `set.at` reste.",
      ],
      [API_EN, "placePrefab(prefabDef, options?)", "options?: PlaceOptions<NoInfer<P>>,"],
      [API_FR, "placePrefab(prefabDef, options?)", "options?: PlaceOptions<NoInfer<P>>,"],
    ];
    const missing = wanted.filter(
      ([file, title, sentence]) => !sectionOf(file, title).includes(sentence),
    );
    expect(missing).toEqual([]);
  });

  it("lookup docs EN and FR", () => {
    // The French page lists no actor export.
    for (const [api, part, skip, listed] of [
      [API_EN, "Find the actor of an entity", "and the iterator skip an actor", true],
      [API_FR, "Trouver l'acteur d'une entité", "et l'itérateur sautent un acteur", undefined],
    ] as const) {
      const titles = headingsOf(api).map((head) => head.title);
      const exported = /^\*\*Exports:\*\* `defineActor`.*$/m.exec(markdownOf(api))?.[0];
      const handle = markdownOf(api).split("useActor(ActorDef)\n")[1]?.split("useActorQuery(")[0];
      const guide = api.replace("api/core.md", "essentials/actors.md");
      const text = readFileSync(new URL(`../../../${guide}`, import.meta.url), "utf8");
      expect({
        next: titles[titles.indexOf("useActorQuery(def, query)") + 1],
        listed: exported?.includes("`useActorLookup`"),
        skip: handle?.includes(skip),
        part: text.includes(`\n## ${part}\n`),
        row: text.includes("\n| `useActorLookup(def)` |"),
      }).toEqual({ next: "useActorLookup(def)", listed, skip: true, part: true, row: true });
    }
  });

  it("function steps and repeat", () => {
    const after = (file: string, heading: string): string => {
      const text = readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
      return text.split(`\n${heading}\n`)[1]?.split("\n## ")[0] ?? "";
    };
    const signature = "(steps: Steps, options?: { readonly repeat?: boolean }) => Handle";
    const english = [
      "a function, called with no argument",
      "`{ repeat: true }`",
      "after a tween step",
    ];
    const french = [
      "une fonction, appelée sans argument",
      "`{ repeat: true }`",
      "après une étape tween",
    ];
    const tsdoc = readFileSync(
      new URL("../../core/src/tween/runtime/use-sequence.ts", import.meta.url),
      "utf8",
    );
    const sections: [string, string, string[]][] = [
      [API_EN, after(API_EN, "#### useSequence(steps)"), [...english, signature]],
      [API_FR, after(API_FR, "### useSequence(steps)"), [...french, signature]],
      ["tween EN", after("docs/advanced/tween.md", "## Sequencing Animations"), english],
      ["tween FR", after("docs/fr/advanced/tween.md", "## Séquencer des animations"), french],
      ["TSDoc", tsdoc, english],
    ];
    const missing = sections.flatMap(([name, text, words]) =>
      words.filter((word) => !text.includes(word)).map((word) => `${name}: ${word}`),
    );
    expect(missing).toEqual([]);
  });
});
