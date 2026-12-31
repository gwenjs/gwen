// gwen:features reach — tree shaking off, a watch build, a late module and a cycle.
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { buildGame, PRELOAD, project, READER, TIMEOUT } from "./reach-helpers.js";
import type { Project } from "./reach-helpers.js";

let game: Project;
beforeEach(() => {
  game = project();
  game.pkg("kit", {
    "index.js": `${PRELOAD}export const a = 1;\nexport function hold() { onPreload(() => {}); }\n`,
  });
  game.write("reader.js", READER);
});
afterEach(() => {
  game.remove();
});

const IDLE = `import "./reader.js";\nimport { a } from "kit";\nglobalThis.x = a;\n`;
const CALLS = `import "./reader.js";\nimport { a, hold } from "kit";\nglobalThis.x = a;\nhold();\n`;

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

describe("gwen:features reach — other builds", { timeout: TIMEOUT }, () => {
  it("treeshake false counts every use", async () => {
    game.write("main.js", IDLE);
    const shaken = await buildGame(game);
    const whole = await buildGame(game, { treeshake: false });
    expect([shaken.flag("scenePreload"), whole.flag("scenePreload")]).toEqual([false, true]);
  });

  it("a watch rebuild follows the game calls", async () => {
    game.write("main.js", IDLE);
    const plugin = gwenFeaturesPlugin();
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
    const flags: unknown[] = [];
    const after = async (main: string | null): Promise<void> => {
      const built = nextBuild(watcher);
      if (main !== null) game.write("main.js", main);
      await built;
      flags.push(plugin.api?.flags().get("scenePreload"));
    };
    try {
      await after(null);
      await after(CALLS);
      await after(IDLE);
    } finally {
      await close(watcher);
    }
    expect(flags).toEqual([false, true, false]);
  });

  it("a late reach of a left out feature fails", async () => {
    game.write("main.js", IDLE);
    game.write("late.js", `import { hold } from "kit";\nhold();\n`);
    // `reader.js` is parsed once the scan is over: the chunk it emits comes too late.
    const emitLate: Plugin = {
      name: "test:emit-late",
      moduleParsed(info) {
        if (info.id === path.join(game.root, "reader.js")) {
          this.emitFile({ type: "chunk", id: path.join(game.root, "late.js") });
        }
      },
    };
    const alone = await buildGame(game);
    const late = await buildGame(game, { plugins: [emitLate] });
    expect({
      alone: [alone.errors, alone.flag("scenePreload")],
      late: late.errors,
    }).toEqual({
      alone: [[], false],
      late: [
        {
          code: "VITE:FEATURE_OFF",
          message: expect.stringContaining(
            'node_modules/kit/index.js:3 uses `onPreload()`, but the "scenePreload" feature was left out',
          ),
        },
      ],
    });
  });

  it("a package import cycle ends", async () => {
    // Each package imports and re-exports the other one.
    game.pkg("ring", {
      "index.js": `import { far } from "gnir";\nexport * from "gnir";\nexport function near() { far(); }\nexport const a = 1;\n`,
    });
    game.pkg("gnir", {
      "index.js": `${PRELOAD}import { near } from "ring";\nexport * from "ring";\nexport function far() { onPreload(() => {}); near(); }\n`,
    });
    const read = async (name: string): Promise<boolean | undefined> => {
      game.write("main.js", `import { ${name} } from "ring";\nglobalThis.x = ${name};\n`);
      return (await buildGame(game)).flag("scenePreload");
    };
    expect([await read("a"), await read("near")]).toEqual([false, true]);
  });
});
