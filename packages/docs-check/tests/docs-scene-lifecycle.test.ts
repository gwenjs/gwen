/** @file The scene pages (EN, FR) say what the scene runtime does: a factory per entry, the order, the stop. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of a repo file with every run of whitespace collapsed, or "" when it is missing. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
  } catch {
    return "";
  }
}

/** The raw text of a repo file, or "" when it is missing. */
function rawOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

const SCENES = ["docs/essentials/scenes.md", "docs/fr/essentials/scenes.md"] as const;
const LAYOUTS = ["docs/essentials/layouts.md", "docs/fr/essentials/layouts.md"] as const;
const HOOKS = ["docs/advanced/hooks.md", "docs/fr/advanced/hooks.md"] as const;

/** The phrases of `phrases` that `file` holds, whatever their case. */
function held(file: string, phrases: readonly string[]): string[] {
  const text = textOf(file).toLowerCase();
  return phrases.filter((phrase) => text.includes(phrase.toLowerCase()));
}

/** The phrases of `phrases` that `file` lacks. */
function lacking(file: string, phrases: readonly string[]): string[] {
  const text = textOf(file);
  return phrases.filter((phrase) => !text.includes(phrase));
}

/** What a scene page may never say about the factory: it runs at the bootstrap, once, for good. */
const FACTORY_BANNED: Readonly<Record<string, readonly string[]>> = {
  en: [
    "at bootstrap",
    "bootstrap time",
    "factory runs once at",
    "callback runs once",
    "runs **once",
    "stays registered on the engine that first built",
    "not on every scene navigation",
  ],
  fr: [
    "au bootstrap",
    "une seule fois au",
    "s'exécute **une seule fois",
    "s'exécute une fois",
    "reste enregistrée sur le moteur qui a construit la scène en premier",
    "pas à chaque navigation",
  ],
};

/** A line cite: a file name and a line number, or a bare `:48`. */
const LINE_CITE =
  /[\w./-]+\.(?:rs|tsx?|mts|cjs|mjs|js|jsonc?|wgsl|css|html|py|toml|md|sh|ya?ml|vue)(?::\d+|#L\d+(?:-L\d+)?)/g;
const BARE_CITE = /`:\d+(?:-\d+)?`/g;

const ORDER = [
  "factory",
  "onPreload",
  "onTransitionExit",
  "scene:beforeLeave",
  "onExit",
  "scene:leave",
  "onEnter",
  "scene:enter",
  "onTransitionEnter",
];

/** The step a line of the order block opens with: `A: onExit()`, `   scene:leave`, `B: factory()`. */
function stepOf(line: string): string | undefined {
  const match = /^\s*(?:[AB]:\s*)?(factory|on\w+|scene:\w+)/.exec(line);
  return match?.[1];
}

/** The plain fence (no language) of `file` that holds `onTransitionExit`: its steps, in order. */
function orderOf(file: string): string[] {
  const plain = [...rawOf(file).matchAll(/^```([^\n]*)\n([\s\S]*?)\n```/gm)].filter(
    (m) => m[1] === "",
  );
  const block = plain.map((m) => m[2] ?? "").find((code) => code.includes("onTransitionExit"));
  if (block === undefined) return [];
  return block.split("\n").flatMap((line) => stepOf(line) ?? []);
}

/** The JSDoc of `onCleanup`, its ` * ` prefixes stripped and its whitespace collapsed. */
function onCleanupDoc(): string {
  const source = rawOf("packages/core/src/cleanup-context.ts");
  const end = source.indexOf("export function onCleanup(");
  const start = source.lastIndexOf("/**", end);
  if (end < 0 || start < 0) return "";
  return source
    .slice(start, end)
    .split("\n")
    .map((line) => line.replace(/^\s*(?:\/\*\*|\*\/|\*)\s?/, ""))
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("the scene lifecycle pages", () => {
  it("scenes.md and layouts.md never say at bootstrap", () => {
    const found = Object.fromEntries(
      [...SCENES, ...LAYOUTS].map((file) => [
        file,
        held(file, FACTORY_BANNED[file.includes("/fr/") ? "fr" : "en"] ?? []),
      ]),
    );
    expect(found).toEqual({
      [SCENES[0]]: [],
      [SCENES[1]]: [],
      [LAYOUTS[0]]: [],
      [LAYOUTS[1]]: [],
    });
  });

  it("scenes.md says the factory runs at each entry and a kept scene is not rebuilt", () => {
    expect({
      en: lacking(SCENES[0], [
        "the factory runs each time the scene is entered",
        "a kept scene woken by `back()` is not rebuilt",
      ]),
      fr: lacking(SCENES[1], [
        "la factory s'exécute à chaque entrée dans la scène",
        "une scène gardée réveillée par `back()` n'est pas reconstruite",
      ]),
    }).toEqual({ en: [], fr: [] });
  });

  it("scenes.md and hooks.md say the cleanups run before any plugin is torn down", () => {
    const en = "`onExit` runs first, then the cleanups, before any plugin is torn down";
    const fr = "`onExit` s'exécute d'abord, puis les cleanups, avant le teardown de tout plugin";
    expect({
      scenesEn: lacking(SCENES[0], [en, "at every leave and at `engine.stop()`"]),
      hooksEn: lacking(HOOKS[0], [en, "at every leave and at `engine.stop()`"]),
      scenesFr: lacking(SCENES[1], [fr, "à chaque sortie et à `engine.stop()`"]),
      hooksFr: lacking(HOOKS[1], [fr, "à chaque sortie et à `engine.stop()`"]),
    }).toEqual({ scenesEn: [], hooksEn: [], scenesFr: [], hooksFr: [] });
  });

  it("scenes.md and hooks.md hold no false sentence on onExit and plugin teardown", () => {
    const en = [
      "never runs at `engine.stop()`",
      "after every plugin teardown",
      "already released",
      "after the `engine:stop` hook and after",
    ];
    const fr = [
      "ne s'exécute jamais à `engine.stop()`",
      "après le teardown de chaque plugin",
      "déjà retirés",
      "après le hook `engine:stop` et après",
    ];
    expect({
      scenesEn: held(SCENES[0], en),
      hooksEn: held(HOOKS[0], en),
      scenesFr: held(SCENES[1], fr),
      hooksFr: held(HOOKS[1], fr),
    }).toEqual({ scenesEn: [], hooksEn: [], scenesFr: [], hooksFr: [] });
  });

  it("scenes.md installs the systems at the enter", () => {
    expect({
      en: lacking(SCENES[0], [
        "installed when the scene is entered",
        "start after the last `onEnter`",
        "removed when the scene is left",
      ]),
      enStale: held(SCENES[0], ["that is not the initial one", "pauses the systems"]),
      fr: lacking(SCENES[1], [
        "installés quand la scène est entrée",
        "démarrent après le dernier `onEnter`",
        "retirés quand la scène est quittée",
      ]),
      frStale: held(SCENES[1], ["n'est pas la scène initiale", "met en pause"]),
    }).toEqual({ en: [], enStale: [], fr: [], frStale: [] });
  });

  it("the order block lists the eight steps in order", () => {
    expect({ en: orderOf(SCENES[0]), fr: orderOf(SCENES[1]) }).toEqual({
      en: ORDER,
      fr: ORDER,
    });
  });

  it("layouts.md links the lifecycle order and holds no copy", () => {
    const fenceWithEnter = (file: string): boolean =>
      [...rawOf(file).matchAll(/^```[^\n]*\n([\s\S]*?)\n```/gm)].some((m) =>
        (m[1] ?? "").includes("scene:enter"),
      );
    expect({
      en: {
        link: textOf(LAYOUTS[0]).includes("#lifecycle-order"),
        copy: fenceWithEnter(LAYOUTS[0]),
      },
      fr: {
        link: textOf(LAYOUTS[1]).includes("#ordre-du-cycle-de-vie"),
        copy: fenceWithEnter(LAYOUTS[1]),
      },
    }).toEqual({
      en: { link: true, copy: false },
      fr: { link: true, copy: false },
    });
  });

  it("scenes.md holds no packages path and names the four VITE codes", () => {
    const codes = [
      "VITE:SCENE_NAME_UNRESOLVED",
      "VITE:SCENE_NAME_DUPLICATE",
      "VITE:MAIN_SCENE_UNKNOWN",
      "VITE:HMR_SCENE_SET_CHANGED",
    ];
    const verdict = (file: string) => {
      const raw = rawOf(file);
      return {
        packages: raw.includes("packages/"),
        cites: (raw.match(LINE_CITE) ?? []).length + (raw.match(BARE_CITE) ?? []).length,
        missing: lacking(file, codes),
      };
    };
    expect({ en: verdict(SCENES[0]), fr: verdict(SCENES[1]) }).toEqual({
      en: { packages: false, cites: 0, missing: [] },
      fr: { packages: false, cites: 0, missing: [] },
    });
  });

  it("the onCleanup JSDoc holds no false sentence", () => {
    const doc = onCleanupDoc();
    expect(doc).toContain("`defineScene` factory");
    expect(
      ["never runs at `engine.stop()`", "after every plugin teardown", "already released"].filter(
        (phrase) => doc.includes(phrase),
      ),
    ).toEqual([]);
  });
});
