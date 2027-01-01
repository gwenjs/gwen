// gwen:features — a package function that passes its options to `defineScene` turns no option on.
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import type { LinkedModule } from "../../src/features/asks.js";
import type { SceneDefiner } from "../../src/features/definer.js";
import type { Take } from "../../src/features/takes.js";
import { tieOf } from "../../src/features/tie.js";
import type { GwenDefiner } from "../../src/pipeline/types.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { build } from "../isolated-server.js";
import {
  buildGame,
  project,
  type GameOptions,
  type Outcome,
  type Project,
} from "./reach-helpers.js";

const FOUR = ["sceneStack", "sceneKeepAlive", "sceneGuards", "scenePreload"];
/** Every flag a use the scan cannot read turns on, in the order `onOf` lists them. */
const ALL = [...FOUR, "sceneNavigation"];
const STACK = ["sceneStack", "sceneNavigation"];
const KEEP = ["sceneKeepAlive", "sceneNavigation"];

const LEVEL: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene", optionsAt: 1 };
const DEEP: GwenDefiner = { ...LEVEL, from: "my-kit/level.js" };
const CORE = `import { defineScene } from "@gwenjs/core/scene";\n`;

/** A function of a package that gives `options` to its `defineScene`. */
const fn = (options = "level", params = "name, level"): string =>
  `(${params}) => defineScene(name, () => 1, ${options})`;
const kit = (options?: string, params?: string): string =>
  `${CORE}export const defineLevel = ${fn(options, params)};\n`;
/** The package in two files: `index.js` gives the function of `level.js`. */
const split = (index = `export { defineLevel } from "./level.js";\n`, level = kit()) => ({
  "index.js": index,
  "level.js": level,
});

const IMPORT = `import { defineLevel } from "my-kit";\n`;
const call = (options = `{ blocks: [] }`): string =>
  `${IMPORT}export const A = defineLevel("Cave", ${options});\n`;

type Files = Readonly<Record<string, string>>;
interface Case extends GameOptions {
  readonly kit?: string | Files;
  readonly main?: string;
  /** Other files of the game. */
  readonly files?: Files;
}

let game: Project;
beforeEach(() => {
  game = project();
  game.pkg("@gwenjs/core", {
    "scene.js": `export const defineScene = (name, setup, options) => ({ name, setup, options });\n`,
  });
});
afterEach(() => game.remove());

/** One build of a game with the package `my-kit`. */
async function built(one: Case): Promise<Outcome> {
  const { kit: files = kit(), main = call(), definers = [LEVEL] } = one;
  game.write("main.js", main);
  for (const [file, code] of Object.entries(one.files ?? {})) game.write(file, code);
  game.pkg("my-kit", typeof files === "string" ? { "index.js": files } : files);
  const outcome = await buildGame(game, { ...one, definers });
  expect(outcome.errors).toEqual([]);
  return outcome;
}

const onOf = (outcome: Outcome): string[] => ALL.filter((name) => outcome.flag(name) === true);

/** The features each case has on. */
async function each(cases: Readonly<Record<string, Case>>): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {};
  for (const [name, one] of Object.entries(cases)) found[name] = onOf(await built(one));
  return found;
}

/** `cases` all give `on`, and the passed-on control `control` gives nothing. */
async function expectOn(on: readonly string[], cases: Readonly<Record<string, Case>>) {
  const expected = Object.fromEntries(Object.keys(cases).map((name) => [name, on]));
  expect(await each({ control: {}, ...cases })).toEqual({ control: [], ...expected });
}

/** The next build of a watcher ends: rejects with the error it has. */
function nextBuild(watcher: unknown): Promise<void> {
  if (typeof watcher !== "object" || watcher === null || !("on" in watcher)) {
    throw new Error("not a watcher");
  }
  const listen = watcher.on;
  if (typeof listen !== "function") throw new Error("not a watcher");
  return new Promise((resolve, reject) => {
    let failed: unknown;
    let started = false;
    let done = false;
    listen.call(watcher, "event", (event: { code: string; error?: unknown }) => {
      if (done) return;
      if (event.code === "BUNDLE_START") started = true;
      if (event.code === "ERROR") failed = event.error;
      if (event.code !== "END" || !started) return;
      done = true;
      if (failed === undefined) resolve();
      else reject(failed);
    });
  });
}

async function close(watcher: unknown): Promise<void> {
  if (typeof watcher !== "object" || watcher === null || !("close" in watcher)) return;
  if (typeof watcher.close === "function") await watcher.close();
}

/** Emits `file` as a chunk once `reader.js` is parsed: the scan is over, it comes too late. */
function emitLate(file: string): Plugin {
  return {
    name: "test:emit-late",
    moduleParsed(info) {
      if (info.id === path.join(game.root, "reader.js")) {
        this.emitFile({ type: "chunk", id: path.join(game.root, file) });
      }
    },
  };
}

describe("gwen:features — options a package passes on", { timeout: 60_000 }, () => {
  it("each form", async () => {
    const keys = ["overlay", "keepAlive", "canEnter", "preload"];
    const oneByOne = `{ ${keys.map((key) => `${key}: level.${key}`).join(", ")} }`;
    const two = {
      "index.js": `export * from "./mid.js";\n`,
      "mid.js": `import { make } from "./level.js";\nexport { make as defineLevel };\n`,
      "level.js": `${CORE}export function make(name, level) { return defineScene(name, () => 1, level); }\n`,
    };
    const bundled = `import { defineScene as d } from "@gwenjs/core/scene";\nfunction _(e, t) { return d(e, () => 1, t); }\nexport { _ as defineLevel };\n`;
    const cases: Record<string, Case> = {
      direct: {},
      spread: { kit: kit("{ ...level }") },
      oneByOne: { kit: kit(oneByOne) },
      byName: { kit: split() },
      star: { kit: split(`export * from "./level.js";\n`) },
      twoFiles: { kit: two },
      bundled: { kit: bundled },
      first: {
        kit: `${CORE}export const defineLevel = (level) => defineScene(level.name, () => 1, level);\n`,
        main: `${IMPORT}export const A = defineLevel({ name: "Cave" });\n`,
        definers: [{ ...LEVEL, optionsAt: 0 }],
      },
      namespace: {
        main: `import * as kit from "my-kit";\nexport const A = kit.defineLevel("Cave", {});\n`,
      },
    };
    const expected = Object.fromEntries(Object.keys(cases).map((name) => [name, []]));
    expect(await each(cases)).toEqual(expected);
  });

  it("game flag", async () => {
    const found = await each({
      overlay: { main: call(`{ overlay: "modal" }`) },
      keepAlive: { main: call(`{ keepAlive: true }`) },
      canEnter: { main: call(`{ canEnter: () => true }`) },
      preload: { main: call(`{ preload: () => {} }`) },
    });
    expect(found).toEqual({
      overlay: STACK,
      keepAlive: KEEP,
      canEnter: ["sceneGuards"],
      preload: ["scenePreload"],
    });
  });

  it("kit fixes", async () => {
    const found = await each({
      after: { kit: kit("{ ...level, keepAlive: true }") },
      before: { kit: kit("{ keepAlive: true, ...level }") },
      beside: { kit: kit("{ overlay: level.overlay, keepAlive: true }") },
    });
    expect(found).toEqual({ after: KEEP, before: KEEP, beside: KEEP });
  });

  it("not passed on", async () => {
    const second = `${CORE}export const defineLevel = (name, level, extra) => {\n  defineScene(name + "x", () => 1, extra);\n  return defineScene(name, () => 1, level);\n};\n`;
    await expectOn(ALL, {
      member: { kit: kit("level.scene") },
      conditional: { kit: kit("level.a ? {} : level") },
      spreadMember: { kit: kit("{ ...level.scene }") },
      secondSpread: { kit: kit("{ ...level, ...globalThis.more }") },
      computed: { kit: kit("{ ...level, [globalThis.key]: 1 }") },
      missing: { kit: kit("globalThis.options", "name") },
      // The definer reads the argument at 1: the one at 2 is read nowhere.
      otherParameter: { kit: second },
    });
    await expectOn(STACK, {
      member: { kit: kit("{ overlay: level.modal }") },
      conditional: { kit: kit("{ overlay: level.a ? 1 : 2 }") },
      spread: { kit: kit("{ ...level, overlay: level.modal }") },
    });
    await expectOn(KEEP, { crossed: { kit: kit("{ keepAlive: level.overlay }") } });
  });

  it("parameter used", async () => {
    const body = (statements: string, options = "level", params = "name, level"): Case => ({
      kit: `${CORE}export function defineLevel(${params}) {\n  ${statements}\n  return defineScene(name, () => 1, ${options});\n}\n`,
    });
    const setup = (code: string, options = "level"): Case => ({
      kit: `${CORE}export const defineLevel = (name, level) => defineScene(name, ${code}, ${options});\n`,
    });
    const copy = "{ ...level }";
    const read = await each({
      members: body(`if (level.blocks) globalThis.log(level.blocks.length, level["depth"]);`),
      inSetup: setup("() => level.blocks.length"),
      given: body("globalThis.prepare(level);", copy),
      givenInSetup: setup("() => globalThis.use(level)", copy),
    });
    expect(read).toEqual({ members: [], inSetup: [], given: [], givenInSetup: [] });
    await expectOn(ALL, {
      givenInSetup: setup("() => globalThis.use(level)"),
      returnedInSetup: setup("() => level"),
      writtenInSetup: setup("() => { level.keepAlive = true; }"),
      taken: body("const { blocks } = level;"),
      renamed: body("const held = level;", "held"),
      prepared: body("globalThis.prepare(level);"),
      assigned: body("Object.assign(level, globalThis.more);"),
      method: body("level.fix();"),
      held: body("globalThis.held = level;"),
      wrapped: body("globalThis.fix({ level });"),
      written: body(`level.overlay = "modal";`),
      replaced: body("level = globalThis.other;"),
      deleted: body("delete level.overlay;"),
      deep: body("level.meta.depth++;"),
      looped: body("for (level.overlay of globalThis.list);"),
      pattern: body("[level.overlay] = globalThis.list;"),
      destructured: body("", "level", "name, { ...level }"),
      defaulted: body("", "level", "name, level = {}"),
      rest: body("", "level", "name, ...level"),
      arguments: body(`arguments[1].overlay = "modal";`),
      evaluated: body("eval(globalThis.text);"),
      copyWritten: body(`level.overlay = "modal";`, copy),
      copyDestructured: body("", copy, "name, { ...level }"),
      copyDefaulted: body("", copy, "name, level = {}"),
      copyRest: body("", copy, "name, ...level"),
      copyArguments: body(`arguments[1].overlay = "modal";`, copy),
      copyEvaluated: body("eval(globalThis.text);", copy),
      // Beside a shadow of `level`, and in it: only `level` is another thing there.
      copyArgumentsInCatch: body(
        `try { globalThis.f(); } catch (level) { arguments[1].overlay = "modal"; }`,
        copy,
      ),
      copyArgumentsByClass: body(`{ class level {} arguments[1].overlay = "modal"; }`, copy),
      copyEvaluatedInCatch: body(
        "try { globalThis.f(); } catch (level) { eval(globalThis.text); }",
        copy,
      ),
      copyItselfInCatch: {
        kit: `${CORE}export const defineLevel = function own(name, level) {\n  try { globalThis.f(); } catch (level) { own(name, level); }\n  return defineScene(name, () => 1, ${copy});\n};\n`,
      },
    });
  });

  it("unread use", async () => {
    const inModule = (more: string): Case => ({ kit: kit() + more });
    const deep = (main: string): Case => ({ kit: split(), main });
    const named = `import { defineLevel } from "my-kit/level.js";\n`;
    await expectOn(ALL, {
      called: inModule(`export const boss = () => defineLevel("boss", globalThis.o);\n`),
      value: inModule(`export const list = [defineLevel];\n`),
      secondName: inModule(`export { defineLevel as other };\n`),
      evaluated: inModule(`(eval)(globalThis.text);\n`),
      gameEvaluated: { main: `${call()}(eval)(globalThis.text);\n` },
      otherModule: {
        kit: {
          ...split(
            `export { defineLevel } from "./level.js";\nexport { boss } from "./boss.js";\n`,
          ),
          "boss.js": `import { defineLevel } from "./level.js";\nexport const boss = () => defineLevel("boss", globalThis.o);\n`,
        },
        main: `import { boss } from "my-kit";\nboss();\n`,
      },
      gameNamed: deep(`${named}export const A = defineLevel("A", globalThis.o);\n`),
      gameNamespace: deep(`import * as kit from "my-kit/level.js";\nglobalThis.kit = kit;\n`),
      gameDynamic: deep(`export const later = import("my-kit/level.js");\n`),
      gameNamespaceExport: deep(`export * as kit from "my-kit/level.js";\n`),
      gameExport: deep(`export { defineLevel } from "my-kit/level.js";\n`),
      // The outside can import an entry: a file of the package too.
      packageEntry: { entries: ["node_modules/my-kit/index.js"] },
      packageDeepEntry: { ...deep(call()), entries: ["node_modules/my-kit/level.js"] },
      gameStar: deep(`export * from "my-kit/level.js";\n`),
      throughStar: {
        ...deep(
          `import { defineLevel } from "./mid.js";\nexport const A = defineLevel("A", globalThis.o);\n`,
        ),
        files: { "mid.js": `export * from "my-kit/level.js";\n` },
      },
      exportedAgain: {
        main: `import { defineLevel } from "./mid.js";\nexport const A = defineLevel("A", globalThis.o);\n`,
        files: { "mid.js": `${IMPORT}export { defineLevel };\n` },
      },
    });

    // A module read after the scan is over is refused: the feature was already left out.
    game.write("reader.js", `globalThis.flag = typeof __GWEN_SCENE_STACK__;\n`);
    game.write("late.js", `${named}defineLevel("late", globalThis.o);\n`);
    game.write("main.js", `import "./reader.js";\n${call()}`);
    game.pkg("my-kit", split());
    const late = await buildGame(game, { definers: [LEVEL], plugins: [emitLate("late.js")] });
    expect(late.errors).toMatchObject([{ code: "VITE:FEATURE_OFF" }]);
  });

  it("other function", async () => {
    game.pkg("other-kit", { "index.js": kit() });
    const local = `${CORE}export const defineLevel = (name, level) => {\n  const defineLevel = ${fn()};\n  return defineLevel(name, level);\n};\n`;
    await expectOn(ALL, {
      otherPackage: {
        main: `${call()}import { defineLevel as other } from "other-kit";\nexport const B = other("B", {});\n`,
      },
      local: { kit: local },
      unexported: {
        kit: `${CORE}const make = ${fn()};\nexport const defineLevel = (name, level) => make(name, level);\n`,
      },
    });
  });

  it("two definers", async () => {
    const BOSS: GwenDefiner = { ...LEVEL, call: "defineBoss" };
    const two = `${CORE}export const defineLevel = ${fn()};\nexport const defineBoss = ${fn()};\n`;
    const both = `import { defineLevel, defineBoss } from "my-kit";\nexport const A = defineLevel("Cave", {});\nexport const B = defineBoss("Boss", {});\n`;
    // Two definers of two functions: each one is tied.
    expect(onOf(await built({ kit: two, main: both, definers: [LEVEL, BOSS] }))).toEqual([]);
    await expectOn(ALL, {
      twoFroms: { kit: split(), definers: [LEVEL, DEEP] },
      twoCalls: {
        kit: `${CORE}const make = ${fn()};\nexport { make as defineLevel, make as defineBoss };\n`,
        definers: [LEVEL, BOSS],
      },
      // Both positions can be read at this call, and the parameter passed on is one of them.
      twoPositions: {
        kit: `${CORE}export const defineLevel = (level) => defineScene(level.name, () => 1, level);\n`,
        main: `${IMPORT}export const A = defineLevel({ name: "Cave" });\n`,
        definers: [LEVEL, { ...LEVEL, optionsAt: 0 }],
      },
    });
  });

  it("watch rebuild", async () => {
    game.write("main.js", call());
    game.pkg("my-kit", split());
    const plugin = gwenFeaturesPlugin(undefined, undefined, undefined, undefined, () => [LEVEL]);
    const watcher: unknown = await build({
      root: game.root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin],
      build: {
        write: false,
        minify: false,
        watch: {},
        rolldownOptions: { input: path.join(game.root, "main.js") },
      },
    });
    const found: string[][] = [];
    const after = async (main: string | null): Promise<void> => {
      const done = nextBuild(watcher);
      if (main !== null) game.write("main.js", main);
      await done;
      found.push(ALL.filter((name) => plugin.api?.flags().get(name) === true));
    };
    try {
      await after(null);
      await after(
        `${call()}import { defineLevel as deep } from "my-kit/level.js";\nglobalThis.held = deep;\n`,
      );
      await after(call());
    } finally {
      await close(watcher);
    }
    expect(found).toEqual([[], ALL, []]);
  });

  it("no optionsAt", async () => {
    game.pkg("other-kit", { "index.js": kit() });
    const plain: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene" };
    const what = "`defineScene` options that are not an object literal";
    const at = "node_modules/my-kit/index.js";
    const expected = {
      on: ALL,
      doubts: FOUR.map((feature) => `${feature} ${at}:2 ${what}`),
      notes: FOUR.map(
        (feature) =>
          `[gwen:features] "${feature}" is in the build to stay safe: ${at}:2 may have ${what}. Set features.${feature} in gwen.config.ts to decide.`,
      ),
    };
    const read = async (definers: readonly GwenDefiner[]) => {
      const outcome = await built({ definers, debug: true });
      return {
        on: onOf(outcome),
        doubts: outcome.doubts
          .filter((use) => FOUR.includes(use.feature))
          .map((use) => `${use.feature} ${use.file}:${use.line} ${use.what}`),
        notes: outcome.notes,
      };
    };
    expect({
      none: await read([]),
      plain: await read([plain]),
      other: await read([{ ...LEVEL, from: "other-kit" }]),
      control: await read([LEVEL]),
    }).toEqual({
      none: expected,
      plain: expected,
      other: expected,
      control: { on: [], doubts: [], notes: [] },
    });
  });

  it("an ambiguous name counts as a use", async () => {
    // Two stars give `defineLevel`, from two bindings: it is not known not to be the function.
    const files = {
      "index.js": `export { defineLevel } from "./level.js";\n`,
      "level.js": kit(),
      "mine.js": `export const defineLevel = () => 1;\n`,
      "both.js": `export * from "./level.js";\nexport * from "./mine.js";\n`,
    };
    const main = `${call()}import * as all from "my-kit/both.js";\nglobalThis.all = all;\n`;
    await expectOn(ALL, { namespace: { kit: files, main } });
  });
});

/** The reads of the maps a tie gets. */
let reads = 0;
class Counted<K, V> extends Map<K, V> {
  override get(key: K): V | undefined {
    reads += 1;
    return super.get(key);
  }
  override has(key: K): boolean {
    reads += 1;
    return super.has(key);
  }
}

interface Linking {
  readonly takes?: readonly Take[];
  readonly stars?: readonly string[];
  /** Source and the module it is. */
  readonly targets?: readonly (readonly [string, string])[];
  /** The bindings it declares and exports. */
  readonly names?: readonly string[];
}

const linked = ({ takes = [], stars = [], targets = [], names = [] }: Linking): LinkedModule => ({
  reach: undefined,
  takes: { takes, stars },
  targets: new Counted(targets),
  exports: { names: new Counted(names.map((name) => [name, name])), used: new Set() },
});

const taking = (source: string, name: string | null, local: string): Take => ({
  source,
  name,
  local,
  reach: undefined,
  at: 0,
});

type Graph = Counted<string, LinkedModule>;

/** `a0` to `a<depth>`: each one gives the next by two `export *`. The last one declares `x`. */
function diamonds(depth: number): Graph {
  const modules: Graph = new Counted();
  for (let at = 0; at < depth; at += 1) {
    const sides = [`l${at}`, `r${at}`];
    const targets = sides.map((side) => [side, side] as const);
    modules.set(`a${at}`, linked({ stars: sides, targets }));
    for (const side of sides) {
      modules.set(side, linked({ stars: ["n"], targets: [["n", `a${at + 1}`]] }));
    }
  }
  return modules.set(`a${depth}`, linked({ names: ["x"] }));
}

/**
 * The definer `call` of the file `from`, whose function is the binding `call` of `at`, and a game
 * that takes it. What the tie says of that function, and the reads it costs.
 */
function tie(modules: Graph, from: string, call: string, at = from) {
  const definer: SceneDefiner = { call, from, makes: "scene", optionsAt: 1 };
  const game = { takes: [taking(from, call, call)], targets: [[from, from] as const] };
  modules.set("game.js", linked(game));
  reads = 0;
  const counts = tieOf(modules, new Set(["game.js"]), new Counted([[definer, from]]));
  const use = { feature: "sceneStack", what: "", file: at, line: 1, doubt: false };
  const tied = counts(at, {
    ...use,
    tie: { kind: "options", binding: call, index: 1, tied: true },
  });
  return { tied, reads };
}

/** A barrel of `size` files of 3 names each, and one `import *` of it for 5 files. */
function barrel(size: number) {
  const modules: Graph = new Counted();
  const files = [...Array.from({ length: size }).keys()];
  for (const at of files) modules.set(`f${at}`, linked({ names: [`A${at}`, `B${at}`, `C${at}`] }));
  const targets = files.map((at) => [`f${at}`, `f${at}`] as const);
  modules.set("lib", linked({ stars: targets.map(([source]) => source), targets }));
  for (let at = 0; at < size / 5; at += 1) {
    const namespace = { takes: [taking("lib", null, "L")], targets: [["lib", "lib"] as const] };
    modules.set(`g${at}`, linked(namespace));
  }
  modules.set("kit.js", linked({ names: ["defineLevel"] }));
  return tie(modules, "kit.js", "defineLevel");
}

/** The diamonds beside the function: a module takes their name. */
function beside(depth: number) {
  const modules = diamonds(depth);
  modules.set("u", linked({ takes: [taking("a0", "x", "x")], targets: [["a0", "a0"]] }));
  modules.set("kit.js", linked({ names: ["defineLevel"] }));
  return tie(modules, "kit.js", "defineLevel");
}

describe("gwen:features — the cost of a tie", () => {
  it("grows as the links do", () => {
    const shapes = {
      barrel: [barrel(30), barrel(60)],
      beside: [beside(6), beside(12)],
      // The diamonds between the definer and its function.
      onTheWay: [tie(diamonds(6), "a0", "x", "a6"), tie(diamonds(12), "a0", "x", "a12")],
    };
    for (const [shape, [small, large]] of Object.entries(shapes)) {
      expect({ shape, tied: [small?.tied, large?.tied] }).toEqual({ shape, tied: [true, true] });
      // Twice the links, about twice the reads.
      expect((large?.reads ?? 0) / (small?.reads ?? 1), shape).toBeLessThan(2.5);
    }
  });
});
