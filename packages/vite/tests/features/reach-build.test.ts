// gwen:features reach — which uses of an installed package a real Vite build counts.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { buildGame, NAV, PRELOAD, project, READER, TIMEOUT } from "./reach-helpers.js";
import type { GameOptions, Project } from "./reach-helpers.js";

let game: Project;
beforeEach(() => {
  game = project();
});
afterEach(() => {
  game.remove();
});

/** A function that holds the preload of a scene. */
const HOLD = `onPreload(() => {});`;
/** An export nobody imports, with a use of another feature: it must stay off. */
const LOST = `${NAV}export function lost() { useScenes().push("x"); }\n`;
/** The same in a function of the module that nothing calls: off even when all exports are asked. */
const LOCAL_LOST = `${NAV}function lost() { useScenes().push("x"); }\n`;

/** `scenePreload` of one build of `main`. */
async function preloadOf(main: string, options: GameOptions = {}): Promise<boolean | undefined> {
  game.write("main.js", main);
  return (await buildGame(game, options)).flag("scenePreload");
}

/** `[scenePreload, sceneHistory]` of one build of `main`. */
async function pairOf(main: string, options: GameOptions = {}): Promise<unknown[]> {
  game.write("main.js", main);
  const built = await buildGame(game, options);
  return [built.flag("scenePreload"), built.flag("sceneHistory")];
}

const use = (name: string, from: string): string =>
  `import { ${name} } from "${from}";\nglobalThis.x = ${name};\n`;

describe("gwen:features reach — real builds", { timeout: TIMEOUT }, () => {
  it("an export counts only when taken", async () => {
    game.pkg("kit", {
      "index.js": `${PRELOAD}export const a = () => 1;\nexport const b = () => ${HOLD}\n`,
    });
    // As the bundlers write it: short names, and a live function with a local of the same letter.
    game.pkg("short", {
      "index.js": [
        `import { onPreload as t } from "@gwenjs/core/scene";`,
        `function _(e) { t(() => e); }`,
        `function g() { const _ = 1; return _; }`,
        `export { _ as preload, g as box };`,
        ``,
      ].join("\n"),
    });
    game.write("reader.js", READER);
    // The bundler is answered at once, the scan later: it must not end before it knows.
    let asked = 0;
    const slow: Plugin = {
      name: "test:slow-again",
      // Before the resolver of Vite, which would answer first.
      enforce: "pre",
      async resolveId(id) {
        if (id !== "kit" || ++asked === 1) return null;
        await new Promise((done) => setTimeout(done, 100));
        return null;
      },
    };
    expect({
      slow: await preloadOf(`import "./reader.js";\n${use("a", "kit")}`, { plugins: [slow] }),
      a: await preloadOf(use("a", "kit")),
      b: await preloadOf(use("b", "kit")),
      box: await preloadOf(use("box", "short")),
      preload: await preloadOf(use("preload", "short")),
    }).toEqual({ slow: false, a: false, b: true, box: false, preload: true });
  });

  it("a doubt follows its reach", async () => {
    game.pkg("world", {
      "index.js": `export { load } from "./level.js";\nexport const other = () => 1;\n`,
      "level.js": `export function load(pool, place) { pool.spawn(place); }\n`,
    });
    const read = async (name: string): Promise<unknown> => {
      game.write("main.js", use(name, "world"));
      // A package is not the code of the author: its note is in the full list only.
      const built = await buildGame(game, { debug: true });
      return [built.flag("actorPlace3d"), built.notes];
    };
    expect({ other: await read("other"), load: await read("load") }).toEqual({
      other: [false, []],
      load: [true, [expect.stringContaining("node_modules/world/level.js:1 may have ")]],
    });
  });

  it("each way of reaching turns on", async () => {
    const hold = `export function hold() { ${HOLD} }\n`;
    game.pkg("lost-kit", { "index.js": `${LOST}export const a = 1;\n` });
    game.pkg("lazy-kit", {
      "index.js": `${LOST}export const open = () => import("./later.js");\n`,
      "later.js": `${PRELOAD}${hold}`,
    });
    game.pkg("far-kit", { "index.js": `${PRELOAD}${LOCAL_LOST}${hold}` });
    game.pkg("same-kit", {
      "index.js": `${PRELOAD}${LOST}function inner() { ${HOLD} }\nexport function outer() { inner(); }\n`,
    });
    game.pkg("file-kit", {
      "index.js": `${LOST}import { hold } from "./deep.js";\nexport function outer() { hold(); }\n`,
      "deep.js": `${PRELOAD}${hold}`,
    });
    game.pkg("chain-kit", {
      "index.js": `${LOST}import { hold } from "far-kit";\nexport function outer() { hold(); }\n`,
    });
    game.pkg("star-kit", {
      "index.js": `export * from "./all.js";\n`,
      "all.js": `${PRELOAD}${LOCAL_LOST}${hold}`,
    });
    game.pkg("top-kit", { "index.js": `${PRELOAD}${LOST}${HOLD}\nexport const a = 1;\n` });
    game.pkg(
      "common-kit",
      {
        "index.js": `const { onPreload } = require("@gwenjs/core/scene");\nmodule.exports.hold = () => ${HOLD}\n`,
      },
      true,
    );
    game.pkg("pure-kit", {
      "index.js": `${PRELOAD}${LOST}function make() { ${HOLD} return 1; }\nexport const v = /* @__PURE__ */ make();\n`,
    });
    const cases: Readonly<Record<string, string>> = {
      // A function of the game that nothing calls still counts.
      gameFile: `${PRELOAD}${use("a", "lost-kit")}function never() { ${HOLD} }\n`,
      lazyInPackage: use("open", "lazy-kit"),
      lazyOfGame: `globalThis.x = () => import("far-kit");\n`,
      sameFile: use("outer", "same-kit"),
      otherFile: use("outer", "file-kit"),
      otherPackage: use("outer", "chain-kit"),
      namespace: `import * as k from "far-kit";\nglobalThis.x = k.hold;\n`,
      star: use("hold", "star-kit"),
      topLevel: use("a", "top-kit"),
      commonJs: `${use("a", "lost-kit")}import { hold } from "common-kit";\nglobalThis.y = hold;\n`,
      pure: use("v", "pure-kit"),
      // A module that reads a flag takes too: it is held before the bundler parses it.
      reader: `${use("hold", "far-kit")}${READER}`,
    };
    const flags: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const [name, main] of Object.entries(cases)) {
      flags[name] = await pairOf(main);
      expected[name] = [true, false];
    }
    expect(flags).toEqual(expected);
  });

  it("a doubt keeps the whole module", async () => {
    const lost = `${PRELOAD}function lost() { ${HOLD} }\n`;
    game.pkg("plain-kit", { "index.js": `${lost}export const a = 1;\n` });
    game.pkg("entry-kit", { "index.js": `${lost}export const a = 1;\n` });
    game.pkg("eval-kit", { "index.js": `${lost}export const run = (text) => eval(text);\n` });
    game.pkg("unread-kit", { "index.js": `${lost}export const a = typeof module;\n` });
    game.pkg("outer-kit", { "index.js": `${lost}export * from "outside-lib";\n` });
    game.pkg("edge-kit", {
      "index.js": `${LOCAL_LOST}export const a = 1;\n`,
      "hidden.js": `${PRELOAD}export function hold() { ${HOLD} }\n`,
    });
    // A plugin after the features one adds an import: no source of the text matches this edge.
    const added: Plugin = {
      name: "test:added-import",
      enforce: "post",
      transform: {
        order: "post",
        handler: (code, id) =>
          id.endsWith("edge-kit/index.js") ? `import "./hidden.js";\n${code}` : null,
      },
    };
    // Of a module the scan cannot read this way, every export of each target is asked.
    game.pkg("far-eval-kit", {
      "index.js": `import { used } from "./far.js";\nexport const run = (text) => eval(text + used);\n`,
      "far.js": `${PRELOAD}export const used = 1;\nexport function other() { ${HOLD} }\n`,
    });
    expect({
      plain: await preloadOf(use("a", "plain-kit")),
      entry: await preloadOf(use("a", "plain-kit"), {
        entries: ["node_modules/entry-kit/index.js"],
      }),
      eval: await preloadOf(use("run", "eval-kit")),
      unread: await preloadOf(use("a", "unread-kit")),
      notExported: await preloadOf(use("nope", "outer-kit"), { external: ["outside-lib"] }),
      // The importer is whole (`sceneHistory`) and its target is asked (`scenePreload`).
      lostEdge: await pairOf(use("a", "edge-kit"), { plugins: [added] }),
      unreadEdges: await preloadOf(use("run", "far-eval-kit")),
    }).toEqual({
      plain: false,
      entry: true,
      eval: true,
      unread: true,
      notExported: true,
      lostEdge: [true, true],
      unreadEdges: true,
    });
  });

  it("each kind of file is package or game", async () => {
    const code = `export const a = 1;\nexport function lost() { ${HOLD} }\n`;
    game.pkg("installed-kit", { "index.js": code });
    // A linked package: its real path is outside the game folder.
    game.write(path.join(game.outside, "linked/package.json"), `{ "name": "linked-kit" }`);
    game.write(path.join(game.outside, "linked/index.js"), code);
    fs.symlinkSync(
      path.join(game.outside, "linked"),
      path.join(game.root, "node_modules/linked-kit"),
      "dir",
    );
    game.write("sub/package.json", `{ "name": "sub-kit", "type": "module" }`);
    game.write("sub/index.js", code);
    game.write("own.js", code);
    game.write(path.join(game.outside, "loose/index.js"), code);
    const virtual: Plugin = {
      name: "test:virtual",
      resolveId: (id) => (id === "virtual:level" ? "\0level.js" : null),
      load: (id) => (id === "\0level.js" ? code : null),
    };
    expect({
      installed: await preloadOf(use("a", "installed-kit")),
      linked: await preloadOf(use("a", "linked-kit")),
      ownManifest: await preloadOf(use("a", "./sub/index.js")),
      gameFolder: await preloadOf(use("a", "./own.js")),
      virtual: await preloadOf(use("a", "virtual:level"), { plugins: [virtual] }),
      noPackage: await preloadOf(use("a", path.join(game.outside, "loose/index.js"))),
    }).toEqual({
      installed: false,
      linked: false,
      ownManifest: true,
      gameFolder: true,
      virtual: true,
      noPackage: true,
    });
  });
});
