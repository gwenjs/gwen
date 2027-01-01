// gwen:features — with `engine.debug`, why a package's `defineScene` keeps the doubt, and two paths.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
const NOT_LITERAL = "`defineScene` options that are not an object literal";

const LEVEL: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene", optionsAt: 1 };
const DEEP: GwenDefiner = { ...LEVEL, from: "my-kit/level.js" };
const BOSS: GwenDefiner = { ...LEVEL, call: "defineBoss" };
const MAKE: GwenDefiner = { ...DEEP, call: "make" };
const CORE = `import { defineScene } from "@gwenjs/core/scene";\n`;
/** The parameter goes to a function of the package too. */
const USED = `globalThis.prepare(level);`;

/** `defineLevel`: `body` on line 3, its `defineScene` on line 4. */
const fn = (body = "", options = "level", params = "name, level"): string =>
  `${CORE}export const defineLevel = (${params}) => {\n  ${body}\n  return defineScene(name, () => 1, ${options});\n};\n`;
/** The package in two files: `index.js` gives the function of `level.js`. */
const split = (level = fn(), index = `export { defineLevel } from "./level.js";\n`) => ({
  "index.js": index,
  "level.js": level,
});

const IMPORT = `import { defineLevel } from "my-kit";\n`;
const call = (options = `{ blocks: [] }`): string =>
  `${IMPORT}export const A = defineLevel("Cave", ${options});\n`;
const IMPORT_DEEP = `import { defineLevel as deep } from "my-kit/level.js";\n`;
const callDeep = (options = `{ blocks: [] }`): string =>
  `${IMPORT_DEEP}export const B = deep("Deep", ${options});\n`;

const INDEX = "node_modules/my-kit/index.js";
const LEVELS = "node_modules/my-kit/level.js";

const copy = (p = "level"): string =>
  `Write \`{ ...${p} }\` in place of \`${p}\`: the package uses \`${p}\` another way.`;
const unread = (what = NOT_LITERAL): string => `The scan did not read: ${what}.`;
const line = (ending: string, at = `${INDEX}:4`, name = "defineLevel"): string =>
  `[gwen:features] my-kit: \`${name}\` keeps the four scene options in the build, at ${at}. ${ending}`;
/** The notes a build prints whatever `engine.debug` says of the definers. */
const base = (at: string, what = NOT_LITERAL): string[] =>
  FOUR.map(
    (feature) =>
      `[gwen:features] "${feature}" is in the build to stay safe: ${at} may have ${what}. Set features.${feature} in gwen.config.ts to decide.`,
  );

type Files = Readonly<Record<string, string>>;
interface Case extends GameOptions {
  readonly kit?: string | Files;
  readonly main?: string;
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
  const { kit: files = fn(), main = call(), definers = [LEVEL] } = one;
  game.write("main.js", main);
  game.pkg("my-kit", typeof files === "string" ? { "index.js": files } : files);
  const outcome = await buildGame(game, { ...one, definers });
  expect(outcome.errors).toEqual([]);
  return outcome;
}

const onOf = (outcome: Outcome): string[] => ALL.filter((name) => outcome.flag(name) === true);
/** The lines that say why, whole. */
const why = (outcome: Outcome): string[] =>
  outcome.notes.filter((note) => note.includes("keeps the four scene options"));

/** The lines of each case, built with `engine.debug`. */
async function lines(cases: Readonly<Record<string, Case>>): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {};
  for (const [name, one] of Object.entries(cases)) {
    found[name] = why(await built({ ...one, debug: true }));
  }
  return found;
}

describe("gwen:features — why a package keeps the doubt", { timeout: 60_000 }, () => {
  it("the line names the copy to write", async () => {
    const direct = await built({ kit: fn(USED), debug: true });
    expect(onOf(direct)).toEqual(ALL);
    expect(direct.notes).toEqual([...base(`${INDEX}:4`), line(copy())]);

    const bundled = `import { defineScene as d } from "@gwenjs/core/scene";\nfunction _(e, t) {\n  globalThis.prepare(t);\n  return d(e, () => 1, t);\n}\nexport { _ as defineLevel };\n`;
    const twice = fn(`defineScene(name + "x", () => 1, level);`);
    const renamed = split(
      `${CORE}export function make(name, level) {\n  ${USED}\n  return defineScene(name, () => 1, level);\n}\n`,
      `export { make as defineLevel } from "./level.js";\n`,
    );
    expect(
      await lines({
        bundled: { kit: bundled },
        twice: { kit: twice },
        firstDeclared: { kit: renamed, definers: [LEVEL, MAKE] },
        otherFirst: { kit: renamed, definers: [MAKE, LEVEL] },
      }),
    ).toEqual({
      bundled: [line(copy("t"))],
      twice: [line(copy(), `${INDEX}:3`), line(copy())],
      firstDeclared: [line(copy(), `${LEVELS}:4`)],
      otherFirst: [line(copy(), `${LEVELS}:4`, "make")],
    });
  });

  it("the line says what was not read", async () => {
    const boss = `export const boss = () => defineLevel("boss", globalThis.o);\n`;
    const oneFrom = `${CORE}const make = (name, level) =>\n  defineScene(name, () => 1, level);\nexport { make as defineLevel, make as defineBoss };\n`;
    const nested = `${CORE}export const defineLevel = (name, level) => {\n  const make = () => defineScene(name, () => 1, level);\n  return make();\n};\n`;
    const everyUse = "The scan did not read every use of `defineLevel`.";
    expect(
      await lines({
        places: { kit: split(), definers: [LEVEL, { ...DEEP, optionsAt: 0 }] },
        oneFrom: { kit: oneFrom, definers: [LEVEL, BOSS] },
        unread: { kit: fn() + boss },
        unreadBeforeCopy: { kit: fn(USED) + boss },
        member: { kit: fn("", "level.scene") },
        spread: { kit: fn("", "{ ...level, ...globalThis.more }") },
        written: { kit: fn(`level.overlay = "modal";`) },
        otherParameter: { kit: fn("", "extra", "name, level, extra") },
        nested: { kit: nested },
      }),
    ).toEqual({
      places: [line("Two definers give `defineLevel` two `optionsAt`.", `${LEVELS}:4`)],
      oneFrom: [line("Two definers name one function from one `from`.", `${INDEX}:3`)],
      unread: [line(everyUse)],
      unreadBeforeCopy: [line(everyUse)],
      member: [line(unread())],
      spread: [line(unread("`defineScene` options from a spread"))],
      written: [line(unread())],
      otherParameter: [line(unread())],
      nested: [line(unread(), `${INDEX}:3`)],
    });
  });

  it("only a debug build that gains says why", async () => {
    const kit = fn(USED);
    expect(why(await built({ kit, debug: true }))).toEqual([line(copy())]);
    // Without `engine.debug`, an installed package has no note at all.
    expect((await built({ kit })).notes).toEqual([]);

    const sure = `{ overlay: "modal", keepAlive: true, canEnter: () => true, preload: () => 1 }`;
    const features = (value: boolean) =>
      Object.fromEntries(FOUR.map((name) => [name, value] as const));
    const unused = `import { other } from "my-kit";\nimport { defineScene } from "@gwenjs/core/scene";\nother();\nexport const B = defineScene("B", () => 1, globalThis.o);\n`;
    const plain: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene" };
    expect(
      await lines({
        tied: { kit: fn("globalThis.log(level.name);") },
        noOptionsAt: { kit, definers: [plain] },
        notReached: { kit: `${kit}export const other = () => 1;\n`, main: unused },
        decided: { kit, features: features(true) },
        leftOut: { kit, features: features(false) },
        sureUses: { kit, main: call(sure) },
        oneSureUse: { kit, main: call(`{ overlay: "modal" }`) },
      }),
    ).toEqual({
      tied: [],
      noOptionsAt: [],
      notReached: [],
      decided: [],
      leftOut: [],
      sureUses: [],
      oneSureUse: [line(copy())],
    });

    // A linked package: its notes of today without `engine.debug`, and no line.
    game.write("main.js", call());
    const linked = path.join(game.outside, "my-kit");
    fs.mkdirSync(linked);
    fs.writeFileSync(path.join(linked, "package.json"), `{ "name": "my-kit", "type": "module" }`);
    fs.writeFileSync(path.join(linked, "index.js"), kit);
    fs.rmSync(path.join(game.root, "node_modules/my-kit"), { recursive: true });
    fs.symlinkSync(linked, path.join(game.root, "node_modules/my-kit"), "dir");
    const at = `${path.join(linked, "index.js")}:4`;
    const read = (debug: boolean) => buildGame(game, { definers: [LEVEL], debug });
    expect((await read(false)).notes).toEqual(base(at));
    expect((await read(true)).notes).toEqual([...base(at), line(copy(), at)]);
  });

  it("two paths of one function", async () => {
    const two = [LEVEL, DEEP];
    const both = call() + callDeep();
    const again = (source: string) =>
      split(fn(), `import { defineLevel } from "${source}";\nexport { defineLevel };\n`);
    const oneFile = [LEVEL, { ...LEVEL, from: "my-kit/index.js" }];
    const index = `import { defineLevel as again } from "my-kit/index.js";\nexport const B = again("B", {});\n`;
    const tied: Record<string, Case> = {
      onePath: {},
      byName: { kit: split(), definers: two },
      deepOnly: { kit: split(), main: callDeep(), definers: two },
      bothPaths: { kit: split(), main: both, definers: two },
      star: { kit: split(fn(), `export * from "./level.js";\n`), main: both, definers: two },
      starByFrom: {
        kit: split(fn(), `export * from "my-kit/level.js";\n`),
        main: both,
        definers: two,
      },
      exportedAgain: { kit: again("./level.js"), main: both, definers: two },
      exportedAgainByFrom: { kit: again("my-kit/level.js"), main: both, definers: two },
      oneFile: { definers: oneFile },
      oneFileBoth: { main: call() + index, definers: oneFile },
    };
    const notes: Record<string, readonly string[]> = {};
    const on: Record<string, string[]> = {};
    for (const [name, one] of Object.entries(tied)) {
      const outcome = await built({ ...one, debug: true });
      on[name] = onOf(outcome);
      notes[name] = outcome.notes;
    }
    const names = Object.keys(tied);
    expect(on).toEqual(Object.fromEntries(names.map((name) => [name, []])));
    expect(notes).toEqual(Object.fromEntries(names.map((name) => [name, []])));

    // The options the game writes still count, through each path.
    const written = call(`{ overlay: "modal" }`) + callDeep(`{ keepAlive: true }`);
    expect(onOf(await built({ kit: split(), main: written, definers: two }))).toEqual([
      "sceneStack",
      "sceneKeepAlive",
      "sceneNavigation",
    ]);

    const through = {
      "index.js": `export { defineLevel } from "./mid.js";\n`,
      "mid.js": `export { defineLevel } from "./level.js";\n`,
      "level.js": fn(),
    };
    const oneFrom = `${CORE}const make = (name, level) => defineScene(name, () => 1, level);\nexport { make as defineLevel, make as defineBoss };\n`;
    const helper = {
      "index.js": `import { helper } from "./helper.js";\nexport const defineLevel = (name, level) => helper(name, level);\n`,
      "helper.js": `${CORE}export const helper = (name, level) => defineScene(name, () => 1, level);\n`,
    };
    // A game file that gives the function again, from its path.
    game.write("mid.js", `export { defineLevel } from "my-kit";\n`);
    const throughGame = `import { defineLevel } from "./mid.js";\nexport const A = defineLevel("A", globalThis.o);\n`;
    // Off the way, a game file and a package with its own copy pass the function on.
    game.write("star.js", `export * from "my-kit";\nexport const other = 1;\n`);
    game.pkg("other-kit", {
      "index.js": `export { defineLevel } from "my-kit";\n`,
      "node_modules/my-kit/package.json": `{ "name": "my-kit", "type": "module" }`,
      "node_modules/my-kit/index.js": `export const defineLevel = (name) => name;\n`,
    });
    const beside = (name: string, from: string) =>
      `${call()}import { ${name} as held } from "${from}";\nglobalThis.held = held;\n`;
    const kept: Record<string, Case> = {
      starOffTheWay: { main: beside("other", "./star.js") },
      anotherCopyByName: { main: beside("defineLevel", "other-kit") },
      helperOfAnotherModule: { kit: helper },
      givenAgainByTheGame: { main: throughGame },
      outerPathWithNoDefiner: {
        kit: through,
        definers: [{ ...LEVEL, from: "my-kit/mid.js" }, DEEP],
      },
      unreadShallow: { kit: split(), main: `${both}globalThis.a = defineLevel;\n`, definers: two },
      unreadDeep: { kit: split(), main: `${both}globalThis.a = deep;\n`, definers: two },
      unreadInside: {
        kit: split(`${fn()}export const list = [defineLevel];\n`),
        definers: two,
      },
      twoPlaces: { kit: split(), main: both, definers: [LEVEL, { ...DEEP, optionsAt: 0 }] },
      oneFrom: { kit: oneFrom, definers: [LEVEL, BOSS] },
    };
    const still: Record<string, string[]> = {};
    for (const [name, one] of Object.entries(kept)) still[name] = onOf(await built(one));
    expect(still).toEqual(Object.fromEntries(Object.keys(kept).map((name) => [name, ALL])));
  });

  it("only the modules on the way are walked", async () => {
    // `\u0065val` is a direct `eval`: it can call the function with anything.
    expect(onOf(await built({}))).toEqual([]);
    const main = `${call()}\\u0065val(globalThis.text);\n`;
    expect(onOf(await built({ main }))).toEqual(ALL);

    game.write("main.js", `${call()}import { held } from "my-kit";\nglobalThis.held = held;\n`);
    game.pkg("my-kit", {
      "index.js": `import "./text.js";\nimport "./escape.js";\nimport "./plain.js";\nexport * from "./mid.js";\nexport { held } from "./held.js";\n`,
      "mid.js": `import { make } from "./level.js";\nexport { make as defineLevel };\n`,
      "level.js": `${CORE}export function make(name, level) { return defineScene(name, () => 1, level); }\n`,
      "held.js": `${CORE}export const held = (level) => defineScene("held", () => 1, level.scene);\n`,
      "plain.js": `${CORE}export const plain = () => defineScene("plain", () => 1, {});\n`,
      "text.js": `globalThis.word = "evaluate";\nexport const text = 1;\n`,
      "escape.js": `globalThis.letter = "\\u0041";\nexport const escape = 1;\n`,
    });
    const walked = async (debug: boolean) => {
      const no = undefined;
      const definers = () => [LEVEL];
      const plugin = gwenFeaturesPlugin(no, no, no, no, definers, () => debug);
      await build({
        root: game.root,
        configFile: false,
        logLevel: "silent",
        plugins: [plugin],
        build: {
          write: false,
          minify: false,
          rolldownOptions: { input: path.join(game.root, "main.js") },
        },
      });
      return plugin.api?.walked?.();
    };
    const modules = (...names: string[]) => names.map((name) => `node_modules/my-kit/${name}.js`);
    expect(await walked(false)).toEqual(modules("escape", "level", "mid", "text"));
    // With `engine.debug`, the line of `held.js` needs its names too.
    expect(await walked(true)).toEqual(modules("escape", "held", "level", "mid", "text"));
  });
});
