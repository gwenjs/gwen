// gwen:features — real Vite builds. A note is printed when its author can act on it, and
// `engine.debug` gives the full list.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import type { FeatureUse, ModuleFeatureInput } from "../../src/features/names.js";
import { buildGame, NAV, project, readLast, TIMEOUT } from "./reach-helpers.js";
import type { GameOptions, Outcome, Project } from "./reach-helpers.js";

/** One rule of each kind: a written key and a doubt import are doubts by themselves. */
const BEACON: ModuleFeatureInput = {
  name: "beacon",
  module: "@acme/beacon",
  required: false,
  flag: "__GWEN_BEACON__",
  uses: [
    { service: "beacon" },
    { import: "useBeacon", from: "@acme/beacon", doubt: true },
    { call: "makeLamp", from: "@acme/beacon", option: "lit" },
  ],
  with: [],
  packages: [],
};

const SERVICE = `the "beacon" service`;
const IMPORTED = "`useBeacon` of @acme/beacon";
const OPTION = "`lit` on `makeLamp()` of @acme/beacon: options the scan cannot read";

/** A written key, on line 1. */
const KEYED = `export const held = (engine) => engine.useService("beacon");\n`;
/** An option the scan cannot read, on line 1. */
const UNREAD = `export const lamp = (options) => makeLamp(options);\n`;
/** Six lines the compiled text does not keep. */
const TYPES = `export interface Cave {\n  readonly depth: number;\n}\nexport type Depth = {\n  readonly value: number;\n};\n`;

const note = (place: string, what: string): string =>
  `[gwen:features] "beacon" is in the build to stay safe: ${place} may have ${what}. Set features.beacon in gwen.config.ts to decide.`;

const warning = (place: string, what: string): string =>
  `[gwen:features] "beacon" is false, and the build cannot read one use. At ${place}: ${what}. ` +
  "The code of the feature is left out of the build. " +
  "If the code is needed, set `features.beacon` to true in `gwen.config.ts`.";

/** The notes of `beacon`: a key the scan cannot read also doubts the scene features. */
const beaconNotes = ({ notes }: Outcome): string[] =>
  notes.filter((message) => message.includes(`"beacon"`));

const listed = (doubts: readonly FeatureUse[]): string[][] =>
  doubts.map((use) => [use.feature, use.file]);

/** A virtual module `virtual:lamp`, with the id `\0lamp.js`. */
const virtual = (code: string): Plugin => ({
  name: "test:virtual",
  resolveId: (id) => (id === "virtual:lamp" ? "\0lamp.js" : null),
  load: (id) => (id === "\0lamp.js" ? code : null),
});

let game: Project;
beforeEach(() => {
  game = project();
  game.write("main.js", `export * from "./game.ts";\n`);
});
afterEach(() => game.remove());

const build = (options: GameOptions = {}): Promise<Outcome> =>
  buildGame(game, { modules: [BEACON], ...options });

describe("gwen:features — the notes of a build", { timeout: TIMEOUT }, () => {
  it("package doubt", async () => {
    game.pkg("tool-kit", { "index.js": UNREAD });
    game.write("main.js", `export { lamp } from "tool-kit";\n`);
    const built = await build();
    expect([built.notes, built.flag("beacon"), listed(built.doubts)]).toEqual([
      [],
      true,
      [["beacon", "node_modules/tool-kit/index.js"]],
    ]);
  });

  it("virtual doubt", async () => {
    game.write("main.js", `export * from "virtual:lamp";\n`);
    const built = await build({ plugins: [virtual(UNREAD)] });
    expect([built.notes, built.flag("beacon"), listed(built.doubts)]).toEqual([
      [],
      true,
      [["beacon", "\0lamp.js"]],
    ]);
  });

  it("linked package", async () => {
    // Its real path is outside the game folder and `node_modules/`: the source of its author.
    game.write(path.join(game.outside, "linked/package.json"), `{ "name": "linked-kit" }`);
    game.write(path.join(game.outside, "linked/index.js"), UNREAD.replace("lamp", "far"));
    game.pkg("tool-kit", { "index.js": UNREAD });
    fs.symlinkSync(
      path.join(game.outside, "linked"),
      path.join(game.root, "node_modules/linked-kit"),
      "dir",
    );
    const linked = note(`${path.join(game.outside, "linked/index.js")}:1`, OPTION);
    game.write("main.js", `export { far } from "linked-kit";\n`);
    const alone = await build();
    // Beside an installed package read before it.
    game.write("main.js", `export { lamp } from "tool-kit";\nexport { far } from "linked-kit";\n`);
    const beside = await build({ plugins: [readLast("linked/index.js", "tool-kit/index.js")] });
    expect([alone.notes, beside.notes]).toEqual([[linked], [linked]]);
  });

  it("variable options", async () => {
    game.write("game.ts", `${TYPES}export const lamp = (options: object) => makeLamp(options);\n`);
    const built = await build();
    expect([built.notes, built.flag("beacon")]).toEqual([[note("game.ts:7", OPTION)], true]);
  });

  it("note names the game", async () => {
    game.pkg("tool-kit", { "index.js": UNREAD });
    game.write("game.ts", UNREAD.replace("lamp", "own"));
    game.write("main.js", `export { lamp } from "tool-kit";\nexport { own } from "./game.ts";\n`);
    const packageFirst = await build({ plugins: [readLast("game.ts", "tool-kit/index.js")] });
    const gameFirst = await build({ plugins: [readLast("tool-kit/index.js", "game.ts")] });
    const own = [note("game.ts:1", OPTION)];
    expect([packageFirst.notes, gameFirst.notes]).toEqual([own, own]);
    expect(listed(packageFirst.doubts)).toEqual([["beacon", "node_modules/tool-kit/index.js"]]);
  });

  it("written service key", async () => {
    const read = async (code: string): Promise<unknown> => {
      game.write("game.ts", code);
      const normal = await build();
      const full = await build({ debug: true });
      const off = await build({ features: { beacon: false } });
      return {
        normal: [normal.notes, normal.flag("beacon"), listed(normal.doubts)],
        full: full.notes,
        off: [off.errors, off.notes, off.warnings],
      };
    };
    const expected = {
      normal: [[], true, [["beacon", "game.ts"]]],
      full: [note("game.ts:1", SERVICE)],
      off: [[], [], [warning("game.ts:1", SERVICE)]],
    };
    expect({
      key: await read(KEYED),
      list: await read(`export const keys = ["beacon"];\n`),
    }).toEqual({ key: expected, list: expected });
  });

  it("warning on a shared line", async () => {
    const off = async (): Promise<readonly string[]> =>
      (await build({ features: { beacon: false } })).warnings;
    // The compiler splits a line of a `.ts`: the source is read again to find the written key.
    const split = async (code: string): Promise<readonly string[]> => {
      game.write("game.ts", `${TYPES}export const a = ${code};\n`);
      return off();
    };
    const object = await split(`(e, o) => ({ s: e.useService("beacon"), l: makeLamp(o) })`);
    const calls = await split(`(e, m) => { e.useService("beacon"); e[m]("beacon"); }`);
    // A `.js` keeps its line: the warning still names the written key, the first use.
    game.write("main.js", `export const a = (e, o) => [e.useService("beacon"), makeLamp(o)];\n`);
    const ts = [warning("game.ts:7", SERVICE)];
    expect({ object, calls, js: await off() }).toEqual({
      object: ts,
      calls: ts,
      js: [warning("main.js:1", SERVICE)],
    });
  });

  it("doubt import rule", async () => {
    game.write("game.ts", `export const held = () => useBeacon();\n`);
    const normal = await build();
    const full = await build({ debug: true });
    const off = await build({ features: { beacon: false } });
    expect([normal.notes, normal.flag("beacon"), listed(normal.doubts)]).toEqual([
      [],
      true,
      [["beacon", "game.ts"]],
    ]);
    expect([full.notes, off.errors, off.warnings]).toEqual([
      [note("game.ts:1", IMPORTED)],
      [],
      [warning("game.ts:1", IMPORTED)],
    ]);
  });

  it("unread service key", async () => {
    game.pkg("@acme/beacon", { "index.js": `export const useBeacon = () => 1;\n` });
    const read = async (code: string): Promise<string[]> => {
      game.write("game.ts", code);
      return beaconNotes(await build());
    };
    expect({
      key: await read(`export const held = (engine, key) => engine.useService(key);\n`),
      method: await read(`export const held = (engine, m) => engine[m]("beacon");\n`),
      value: await read(`export const held = [makeLamp];\n`),
      spread: await read(`export const lamp = (o) => makeLamp({ ...o });\n`),
      star: await read(`export * from "@acme/beacon";\n`),
    }).toEqual({
      key: [note("game.ts:1", `${SERVICE}: a key the scan cannot read`)],
      method: [note("game.ts:1", SERVICE)],
      value: [
        note("game.ts:1", "`lit` on `makeLamp()` of @acme/beacon: the function is used as a value"),
      ],
      spread: [note("game.ts:1", "`lit` on `makeLamp()` of @acme/beacon: options from a spread")],
      star: [note("game.ts:1", `${IMPORTED}: the package is re-exported`)],
    });
  });

  it("unread option wins", async () => {
    const lamp = `export const lamp = (options) => makeLamp(options);\n`;
    const read = async (code: string): Promise<string[]> => {
      game.write("game.ts", code);
      return (await build()).notes.slice();
    };
    const oneLine = {
      key: await read(
        `export const a = (engine, o) => [engine.useService("beacon"), makeLamp(o)];\n`,
      ),
      imported: await read(`export const a = (o) => [useBeacon(), makeLamp(o)];\n`),
    };
    const above = {
      key: await read(`${KEYED}${lamp}`),
      imported: await read(`export const held = () => useBeacon();\n${lamp}`),
    };
    // Two files of the game, the one of the written key read first.
    game.write("main.js", `export * from "./a.ts";\nexport * from "./b.ts";\n`);
    game.write("a.ts", KEYED);
    game.write("b.ts", lamp);
    const files = (await build({ plugins: [readLast("b.ts", "a.ts")] })).notes;
    expect({ oneLine, above, files }).toEqual({
      oneLine: { key: [note("game.ts:1", OPTION)], imported: [note("game.ts:1", OPTION)] },
      above: { key: [note("game.ts:2", OPTION)], imported: [note("game.ts:2", OPTION)] },
      files: [note("b.ts:1", OPTION)],
    });
  });

  it("same words, second line", async () => {
    game.write(
      "game.ts",
      `${TYPES}${KEYED}export const other = (engine, m) => engine[m]("beacon");\n`,
    );
    expect((await build()).notes).toEqual([note("game.ts:8", SERVICE)]);
  });

  it("true gets no note", async () => {
    game.write("game.ts", UNREAD);
    const features = { beacon: true };
    const normal = await build({ features });
    const full = await build({ features, debug: true });
    expect([normal.notes, full.notes, full.flag("beacon")]).toEqual([[], [], true]);
  });

  it("debug full list", async () => {
    // The scene features have a sure use in the game: no note, even with a doubt in a package.
    game.pkg("tool-kit", {
      "index.js": `${NAV}${KEYED}export const all = () => [useScenes()];\n`,
    });
    game.write("game.ts", `${NAV}export const go = () => useScenes().push("A");\n`);
    game.write("own.ts", `${KEYED.replace("held", "own")}${UNREAD}`);
    const sources = ["tool-kit", "./game.ts", "./own.ts", "virtual:lamp"];
    game.write("main.js", sources.map((source) => `export * from "${source}";\n`).join(""));
    const built = await build({
      debug: true,
      plugins: [virtual(UNREAD.replace("lamp", "glow"))],
    });
    expect([...built.notes].sort()).toEqual(
      [
        note("own.ts:2", OPTION),
        note("node_modules/tool-kit/index.js:2", SERVICE),
        note("\0lamp.js", OPTION),
      ].sort(),
    );
  });
});
