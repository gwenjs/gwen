// gwen:features — each message names the line the author wrote, not a line of the compiled text.
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import type { GwenDefiner } from "../../src/pipeline/types.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { createServer } from "../isolated-server.js";
import { buildGame, project, READER, readLast, TIMEOUT, type Project } from "./reach-helpers.js";

/** Six lines the compiled text does not keep: every line under them moves. */
const TYPES = `export interface Cave {\n  readonly depth: number;\n}\nexport type Depth = {\n  readonly value: number;\n};\n`;
const NAV = `import { useScenes } from "@gwenjs/core/scene";\n`;
const SCENE = `import { defineScene } from "@gwenjs/core/scene";\n`;
/** `push()` at line 8 of the source. */
const PUSH = `${TYPES}${NAV}export const go = () => useScenes().push("Shop");\n`;
/** A doubt of `sceneHistory` at line 8 of the source. */
const HELD = `${TYPES}${NAV}export const held = useScenes();\n`;

const LEVEL: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene", optionsAt: 1 };
/** A call of a definer at line 8 of the source. */
const LEVELS = `${TYPES}import { defineLevel } from "my-kit";\nexport const A = defineLevel("A", { overlay: "modal" });\n`;

const HISTORY: FeaturesOption = { sceneHistory: false };
const CODE = "VITE:FEATURE_OFF";

let game: Project;
beforeEach(() => {
  game = project();
  game.pkg("my-kit", {
    "index.js": `${SCENE}export const defineLevel = (name, level) => defineScene(name, () => level);\n`,
  });
  game.write("main.js", `export * from "./game.ts";\n`);
});
afterEach(() => game.remove());

const refused = (place: string) => [{ code: CODE, message: expect.stringContaining(place) }];

/** The notes of a navigator exported by its module: one for each feature it keeps. */
const noted = (place: string) =>
  ["sceneNavigation", "sceneHistory"].map((feature) =>
    expect.stringContaining(
      `"${feature}" is in the build to stay safe: ${place} may have a scene navigator exported by its module.`,
    ),
  );

/** A plugin that writes the text of the modules whose id ends with `name`. */
const writes = (name: string, write: (code: string) => string): Plugin => ({
  name: "test:writes",
  enforce: "pre",
  transform: (code, id) => (id.endsWith(name) ? write(code) : null),
});

/** The error of the dev server for `/game.ts`, `"served"` when it has none. */
async function served(
  features: FeaturesOption,
  definers: readonly GwenDefiner[] = [],
): Promise<unknown> {
  const plugin = gwenFeaturesPlugin(
    () => features,
    undefined,
    undefined,
    undefined,
    () => definers,
  );
  const server = await createServer({
    root: game.root,
    configFile: false,
    logLevel: "silent",
    plugins: [plugin],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { host: "127.0.0.1", port: 0 },
  });
  try {
    return await server.transformRequest(path.join(game.root, "game.ts")).then(
      () => "served",
      (error: unknown) => error,
    );
  } finally {
    await server.close();
  }
}

describe("gwen:features — the place a message names", { timeout: TIMEOUT }, () => {
  it("the note names the source", async () => {
    game.write("game.ts", HELD);
    const { notes } = await buildGame(game);
    expect(notes).toEqual(noted("game.ts:8"));
  });

  it("a build refuses a use", async () => {
    game.write("game.ts", PUSH);
    const { errors } = await buildGame(game, { features: HISTORY });
    expect(errors).toEqual(refused("game.ts:8 uses `push()`"));
  });

  it("dev refuses a use", async () => {
    game.write("game.ts", PUSH);
    expect(await served(HISTORY)).toMatchObject(refused("game.ts:8 uses `push()`")[0] ?? {});
  });

  it("a followed feature", async () => {
    game.write("game.ts", `${TYPES}${SCENE}export const Menu = defineScene("Menu", () => 1);\n`);
    const { errors } = await buildGame(game, {
      features: { simulationHold: false, hiddenHold: false },
    });
    expect(errors).toEqual(refused(`"scenes" is on: game.ts:8 uses \`defineScene()\``));
  });

  it("a late module", async () => {
    game.write("late.ts", PUSH);
    game.write("reader.js", READER);
    game.write("main.js", `import "./reader.js";\n`);
    // The module that reads a flag is parsed once the scan is over: its chunk comes too late.
    const emitLate: Plugin = {
      name: "test:emit-late",
      moduleParsed(info) {
        if (info.id === path.join(game.root, "reader.js")) {
          this.emitFile({ type: "chunk", id: path.join(game.root, "late.ts") });
        }
      },
    };
    const { errors } = await buildGame(game, { plugins: [emitLate] });
    expect(errors).toEqual(refused("late.ts:8 uses the scene navigator, but the"));
  });

  it("sure under a doubt", async () => {
    // A `case` with no braces: the scope index cannot say whether line 12 means the import.
    const main = [
      `import { useScenes as nav } from "@gwenjs/core/scene";`,
      `export const pick = (x: number) => {`,
      `  switch (x) {`,
      `    case 1:`,
      `      const nav = () => globalThis.other;`,
      `      return nav().push("A");`,
      `  }`,
      `  return 0;`,
      `};`,
      `export const go = () => nav().push("B");`,
      ``,
    ].join("\n");
    game.write("game.ts", `${TYPES}${main}`);
    const { errors } = await buildGame(game, { features: HISTORY });
    expect(errors).toEqual(refused("game.ts:16 uses `push()`"));
  });

  it("an unshown use gets no other line", async () => {
    // The plugin adds a `back()`: the source shows a `push()` of the same feature only.
    game.write("game.ts", PUSH);
    const added = writes("game.ts", (code) => `useScenes().back();\n${code}`);
    const { errors } = await buildGame(game, { features: HISTORY, plugins: [added] });
    expect(errors).toEqual(refused("game.ts uses `back()`"));
  });

  it("a plugin-written file", async () => {
    game.write("game.ts", `${TYPES}export const go = 1;\n`);
    const wrote = (code: string): Plugin => writes("game.ts", () => code);
    const error = await buildGame(game, { features: HISTORY, plugins: [wrote(PUSH)] });
    const note = await buildGame(game, { plugins: [wrote(HELD)] });
    expect([error.errors, note.notes]).toEqual([
      refused("game.ts uses `push()`"),
      noted("game.ts"),
    ]);
  });

  it("a virtual module", async () => {
    game.write("main.js", `export * from "virtual:level";\n`);
    const virtual = (code: string): Plugin => ({
      name: "test:virtual",
      resolveId: (id) => (id === "virtual:level" ? "\0level.js" : null),
      load: (id) => (id === "\0level.js" ? code : null),
    });
    const push = `${NAV}export const go = () => useScenes().push("Shop");\n`;
    const held = `${NAV}export const held = useScenes();\n`;
    const error = await buildGame(game, { features: HISTORY, plugins: [virtual(push)] });
    // A virtual module is no code of the author: its note is in the full list only.
    const note = await buildGame(game, { plugins: [virtual(held)], debug: true });
    expect([error.errors, note.notes]).toEqual([
      refused("\0level.js uses `push()`"),
      noted("\0level.js"),
    ]);
  });

  it("an unparseable source", async () => {
    // A file in a syntax of its own, which a plugin turns into a script.
    game.write("game.ts", `level Shop {\n`);
    const compiled = writes("game.ts", () => PUSH);
    const { errors } = await buildGame(game, { features: HISTORY, plugins: [compiled] });
    expect(errors).toEqual(refused("game.ts uses `push()`"));
  });

  it("a build refuses a definer call", async () => {
    game.write("game.ts", LEVELS);
    const { errors } = await buildGame(game, {
      features: { sceneStack: false },
      definers: [LEVEL],
    });
    expect(errors).toEqual(refused("game.ts:8 uses an overlay"));
  });

  it("dev keeps the line after a later config", async () => {
    // A rule of a module: the line of the source is found with the rules of that server only.
    const beacon: ModuleFeatureInput = {
      name: "beacon",
      module: "@acme/beacon",
      required: false,
      flag: "__GWEN_BEACON__",
      uses: [{ call: "makeLamp", from: "@acme/beacon", option: "lit" }],
      with: [],
      packages: [],
    };
    let modules = [beacon];
    const plugin = gwenFeaturesPlugin(
      () => ({ beacon: false }),
      undefined,
      () => modules,
    );
    game.write("game.ts", `${TYPES}export const lamp = makeLamp({ lit: true });\n`);
    const start = () =>
      createServer({
        root: game.root,
        configFile: false,
        logLevel: "silent",
        plugins: [plugin],
        optimizeDeps: { noDiscovery: true, include: [] },
        server: { host: "127.0.0.1", port: 0 },
      });
    const running = await start();
    try {
      // A later `config`, with no rule: a refused restart leaves the first server running.
      modules = [];
      await (await start()).close();
      const failure: unknown = await running.transformRequest(path.join(game.root, "game.ts")).then(
        () => "served",
        (error: unknown) => error,
      );
      expect(failure).toMatchObject(refused("game.ts:7 uses `lit`")[0] ?? {});
    } finally {
      await running.close();
    }
  });

  it("definer with a query", async () => {
    game.write("main.js", `export * from "./game.ts?foo=1";\n`);
    game.write("game.ts", LEVELS);
    const { errors } = await buildGame(game, {
      features: { sceneStack: false },
      definers: [LEVEL],
    });
    expect(errors).toEqual(refused("game.ts:8 uses an overlay"));
    // Its text, imported raw and read after it, has no definer: the line stays for the notes.
    game.write("main.js", `import "./game.ts?foo=1";\nimport "./game.ts?raw";\n`);
    game.write("game.ts", LEVELS.replace(`{ overlay: "modal" }`, "globalThis.options"));
    const { notes } = await buildGame(game, {
      definers: [LEVEL],
      plugins: [readLast("?raw", "?foo=1")],
    });
    expect(notes).toEqual(Array(4).fill(expect.stringContaining("game.ts:8 may have ")));
  });

  it("dev refuses a definer call", async () => {
    game.write("game.ts", LEVELS);
    expect(await served({ sceneStack: false }, [LEVEL])).toMatchObject(
      refused("game.ts:8 uses an overlay")[0] ?? {},
    );
  });
});
