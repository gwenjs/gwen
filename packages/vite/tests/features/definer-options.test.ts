// gwen:features — the options of a scene given through a function of a package (a definer).
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { GwenDefiner } from "../../src/pipeline/types.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { build, createServer } from "../isolated-server.js";
import { failuresOf, project, TIMEOUT, type Failure, type Project } from "./reach-helpers.js";

const FOUR = ["sceneStack", "sceneKeepAlive", "sceneGuards", "scenePreload"];
/** Every flag a use the scan cannot read turns on, in the order `on` lists them. */
const ALL = [...FOUR, "sceneNavigation"];
const STACK = ["sceneStack", "sceneNavigation"];

const LEVEL: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene", optionsAt: 1 };
const CORE = `import { defineScene } from "@gwenjs/core/scene";\n`;
/** A function of a package with no options on its `defineScene`: only its call turns flags on. */
const kitOf = (params: string, name = "name") =>
  `${CORE}export const defineLevel = (${params}) => defineScene(${name}, () => level);\n`;
const KIT = kitOf("name, level");
const IMPORT = `import { defineLevel } from "my-kit";\n`;

let game: Project;
beforeEach(() => {
  game = project();
  game.pkg("@gwenjs/core", {
    "scene.js": `export const defineScene = (name, setup, options) => ({ name, setup, options });\n`,
  });
});
afterEach(() => game.remove());

const pluginOf = (definers: readonly GwenDefiner[], features?: FeaturesOption) =>
  gwenFeaturesPlugin(
    () => features,
    undefined,
    undefined,
    undefined,
    () => definers,
  );

interface Options {
  /** The text of `index.js` of `my-kit`. */
  readonly kit?: string;
  readonly definers?: readonly GwenDefiner[];
  readonly features?: FeaturesOption;
}

interface Read {
  /** The features of `ALL` the build has on. */
  readonly on: readonly string[];
  /** By feature of the four that only a doubt keeps: where, and what the note says. */
  readonly doubted: Readonly<Record<string, string>>;
  readonly whats: readonly string[];
  readonly errors: readonly Failure[];
  /** The warnings of `gwen:features`. */
  readonly warnings: readonly string[];
}

/** One build of a game whose entry is `main`. */
async function read(main: string, options: Options = {}): Promise<Read> {
  const { kit = KIT, definers = [LEVEL], features } = options;
  game.write("main.js", main);
  game.pkg("my-kit", { "index.js": kit });
  const plugin = pluginOf(definers, features);
  let errors: readonly Failure[] = [];
  const warnings: string[] = [];
  try {
    await build({
      root: game.root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin],
      build: {
        write: false,
        minify: false,
        rolldownOptions: {
          input: path.join(game.root, "main.js"),
          onLog(level, log) {
            if (level === "warn" && log.message.startsWith("[gwen:features]")) {
              warnings.push(log.message);
            }
          },
        },
      },
    });
  } catch (error) {
    errors = failuresOf(error);
  }
  const doubts = (plugin.api?.doubts() ?? []).filter((use) => FOUR.includes(use.feature));
  return {
    on: ALL.filter((name) => plugin.api?.flags().get(name) === true),
    doubted: Object.fromEntries(doubts.map((use) => [use.feature, `${use.file}:${use.line}`])),
    whats: doubts.map((use) => use.what),
    errors,
    warnings,
  };
}

/** The `on` of one build for each case. */
async function onOf(cases: Readonly<Record<string, Options & { main: string }>>) {
  const found: Record<string, readonly string[]> = {};
  for (const [name, one] of Object.entries(cases)) found[name] = (await read(one.main, one)).on;
  return found;
}

const fourAt = (at: string) => Object.fromEntries(FOUR.map((feature) => [feature, at]));
const level = (options: string) => `${IMPORT}export const A = defineLevel("A", ${options});\n`;

describe("gwen:features — the options of a scene of a package", { timeout: 60_000 }, () => {
  it("one option, one flag", async () => {
    const none = `${level(`{ blocks: [], keepAlive: false, overlay: undefined }`)}export const B = defineLevel("B");\nexport const C = defineLevel("C", undefined);\n`;
    const found = await onOf({
      overlay: { main: level(`{ overlay: "modal", blocks: [] }`) },
      keepAlive: { main: level(`{ keepAlive: true }`) },
      canEnter: { main: level(`{ canEnter: () => true }`) },
      preload: { main: level(`{ preload: () => {} }`) },
      none: { main: none },
      first: {
        main: `${IMPORT}export const A = defineLevel({ name: "A", overlay: "modal" });\n`,
        kit: kitOf("level", "level.name"),
        definers: [{ ...LEVEL, optionsAt: 0 }],
      },
    });
    expect(found).toEqual({
      overlay: STACK,
      keepAlive: ["sceneKeepAlive", "sceneNavigation"],
      canEnter: ["sceneGuards"],
      preload: ["scenePreload"],
      none: [],
      first: STACK,
    });
  });

  it("other call forms", async () => {
    const use = `("A", { overlay: "modal" });\n`;
    const found = await onOf({
      renamed: {
        main: `import { defineLevel as level } from "my-kit";\nexport const A = level${use}`,
      },
      namespace: {
        main: `import * as kit from "my-kit";\nexport const A = kit.defineLevel${use}`,
      },
    });
    expect(found).toEqual({ renamed: STACK, namespace: STACK });
  });

  it("unread options", async () => {
    const cases = {
      variable: "options",
      conditional: "globalThis.dark ? {} : undefined",
      spread: "{ ...options }",
      computedKey: "{ [globalThis.key]: true }",
    };
    const calls: Record<string, string> = { spreadArgument: "defineLevel(...options)" };
    for (const [name, options] of Object.entries(cases)) {
      calls[name] = `defineLevel("A", ${options})`;
    }
    for (const [name, call] of Object.entries(calls)) {
      const main = `${IMPORT}const options = globalThis.options;\nexport const A = ${call};\n`;
      const { doubted, whats } = await read(main);
      expect({ name, doubted }).toEqual({ name, doubted: fourAt("main.js:3") });
      expect(whats.filter((what) => !what.includes("`defineLevel`"))).toEqual([]);
    }
  });

  it("unread uses", async () => {
    const star = `import * as kit from "my-kit";\n`;
    /** Name to the game, and the line of its doubts. */
    const cases: Record<string, readonly [main: string, line: number]> = {
      value: [`${IMPORT}export const held = [defineLevel];\n`, 2],
      constRename: [`${IMPORT}const define = defineLevel;\nexport const A = define("A", {});\n`, 2],
      exportFrom: [`export { defineLevel } from "my-kit";\n`, 1],
      exportStar: [`export * from "my-kit";\n`, 1],
      exported: [`${IMPORT}export { defineLevel };\n`, 2],
      namespace: [`${star}export const held = kit;\n`, 2],
      member: [`${star}export const A = kit[globalThis.pick]("A", {});\n`, 2],
      dynamic: [`export const later = import("my-kit");\n`, 1],
      required: [`export const later = require("my-kit");\n`, 1],
      otherSource: [
        `import { defineLevel } from "my-kit/index.js";\nexport const A = defineLevel("A", {});\n`,
        1,
      ],
    };
    const found: Record<string, Read["doubted"]> = {};
    const expected: Record<string, Read["doubted"]> = {};
    for (const [name, [main, line]] of Object.entries(cases)) {
      found[name] = (await read(main)).doubted;
      expected[name] = fourAt(`main.js:${line}`);
    }
    expect(found).toEqual(expected);
  });

  it("one name, two packages", async () => {
    game.pkg("other-kit", { "index.js": kitOf("level, name") });
    const two: readonly GwenDefiner[] = [LEVEL, { ...LEVEL, from: "other-kit", optionsAt: 0 }];
    const both = `${IMPORT}import { defineLevel as other } from "other-kit";\nexport const A = defineLevel("A", { keepAlive: true });\nexport const B = other({ preload: () => {} }, "B");\n`;
    expect((await read(both, { definers: two })).on).toEqual([
      "sceneKeepAlive",
      "scenePreload",
      "sceneNavigation",
    ]);

    game.pkg("other-kit", { "index.js": KIT });
    const plain: GwenDefiner = { call: "defineLevel", from: "other-kit", makes: "scene" };
    const one = `${IMPORT}import { defineLevel as other } from "other-kit";\nexport const A = defineLevel("A", { canEnter: () => true });\nexport const B = other("B", { overlay: "modal" });\n`;
    expect((await read(one, { definers: [LEVEL, plain] })).on).toEqual(["sceneGuards"]);
  });

  it("an undecided name is a doubt", async () => {
    // A `case` with no braces: the scope index cannot say whether the call is to the local.
    const main = `${IMPORT}const own = () => 1;\nexport const pick = (x) => {\n  switch (x) {\n    case 1:\n      const defineLevel = own;\n      return defineLevel("A", { overlay: 1 });\n  }\n};\n`;
    expect((await read(main)).doubted).toEqual({ sceneStack: "main.js:7" });
    expect((await read(main, { features: { sceneStack: false } })).errors).toEqual([]);
    // A sure use on the same line replaces the guess.
    const both = `${CORE}${main.replace("1 });", '1 }) ?? defineScene("S", () => 1, { overlay: 1 });')}`;
    expect((await read(both, { features: { sceneStack: false } })).errors).toMatchObject([
      { code: "VITE:FEATURE_OFF" },
    ]);
  });

  it("the warning names the source line", async () => {
    // The types are gone from the text the scan reads: its lines are not those of the source.
    game.write(
      "level.ts",
      `export interface Cave {\n  readonly depth: number;\n}\nexport type Depth = {\n  readonly value: number;\n};\n\nexport { defineLevel } from "my-kit";\n`,
    );
    const { warnings } = await read(`export * from "./level.ts";\n`, {
      features: { sceneStack: false },
    });
    expect(warnings).toEqual([expect.stringContaining("At level.ts:8: ")]);
  });

  it("fails the build", async () => {
    const { errors } = await read(level(`{ overlay: "modal" }`), {
      features: { sceneStack: false },
    });
    expect(errors).toEqual([
      { code: "VITE:FEATURE_OFF", message: expect.stringContaining("main.js:2 uses an overlay") },
    ]);
  });

  it("fails in dev too", { timeout: TIMEOUT * 3 }, async () => {
    game.write("main.js", level(`{ overlay: "modal" }`));
    game.write("title.js", `import { label } from "my-kit";\nexport const title = label;\n`);
    game.pkg("my-kit", { "index.js": `${KIT}export const label = "kit";\n` });
    /** The import of the kit as the server writes it, and the error of the game module. */
    const serve = async (optimizeDeps: Plugin) => {
      const server = await createServer({
        root: game.root,
        configFile: false,
        logLevel: "silent",
        plugins: [pluginOf([LEVEL], { sceneStack: false }), optimizeDeps],
        server: { host: "127.0.0.1", port: 0 },
      });
      try {
        await server.listen();
        const title = await server.transformRequest("/title.js");
        const code = await server.transformRequest("/main.js").then(
          () => "served",
          // On the dev server `pluginCode` is the text of the module: the code is `code`.
          (error: unknown) =>
            error instanceof Error && "code" in error ? error.code : String(error),
        );
        return { from: /from "([^"?]*)/.exec(title?.code ?? "")?.[1], code };
      } finally {
        await server.close();
      }
    };
    const optimize = (include: string[]): Plugin => ({
      name: "test:optimize",
      configEnvironment: () => ({ optimizeDeps: { noDiscovery: true } }),
      configResolved(config) {
        config.optimizeDeps.include = include;
        for (const environment of Object.values(config.environments)) {
          environment.optimizeDeps.include = include;
        }
      },
    });
    expect([await serve(optimize(["my-kit"])), await serve(optimize([]))]).toEqual([
      // The cache of this server is outside the game folder: its chunk is a `/@fs/` path.
      { from: expect.stringContaining("/.vite/deps/my-kit.js"), code: "VITE:FEATURE_OFF" },
      { from: "/node_modules/my-kit/index.js", code: "VITE:FEATURE_OFF" },
    ]);
  });
});
