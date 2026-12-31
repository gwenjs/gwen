// gwen:features reach — tree shaking off, a watch build, a late module and a cycle.
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build } from "../isolated-server.js";
import { planFeatures, resolveFeatures } from "../../src/features/flags.js";
import { FeatureGraph } from "../../src/features/graph.js";
import { reachOf } from "../../src/features/reach.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { takesOf } from "../../src/features/takes.js";
import { parseModule } from "../../src/pipeline/parse.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { buildGame, NAV, PRELOAD, project, READER, TIMEOUT } from "./reach-helpers.js";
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

/** Records one module as `gwen:features` does. `added`: an import that no source of it has. */
function read(
  graph: FeatureGraph,
  id: string,
  code: string,
  sources: Readonly<Record<string, string>> = {},
  added: readonly string[] = [],
): void {
  const { program } = parseModule(id, code);
  const reach = id.includes("/node_modules/") ? reachOf(program, code) : undefined;
  const { rules } = planFeatures();
  const uses = featureUsesIn(code, id, rules, undefined, new Set(), () => program, reach);
  const targets = new Map(Object.entries(sources));
  graph.record(id, uses, { reach, takes: takesOf(program, reach), targets });
  graph.parsed(id, [...targets.values(), ...added], !id.endsWith("/index.js"));
}

/**
 * Three builds of a graph whose bundler reads again the game module only: what Vite 8 does not do,
 * so no real build shows it. Gives `[scenePreload, sceneHistory, actorPlace3d]` of each.
 */
function rebuilds(): unknown[][] {
  const graph = new FeatureGraph();
  const main = "/game/main.js";
  const [kit, glue, hidden, chunk] = ["kit", "glue", "hidden", "chunk"].map(
    (name) => `/game/node_modules/${name}/index.js`,
  );
  return [IDLE, CALLS, IDLE].map((code, build) => {
    graph.start(build > 0);
    graph.expect(main);
    read(graph, main, code, { kit: kit ?? "", glue: glue ?? "" });
    if (build === 0) {
      read(
        graph,
        kit ?? "",
        `${PRELOAD}export const a = 1;\nexport function hold() { onPreload(() => {}); }\n`,
      );
      // Another plugin adds an import to `glue`: all of its target is asked.
      read(graph, glue ?? "", `export const g = 1;\n`, {}, [hidden ?? ""]);
      read(graph, hidden ?? "", `${NAV}export function open() { useScenes().push("x"); }\n`);
      // An emitted chunk: an entry that only the first build expects.
      graph.expect(chunk ?? "");
      graph.parsed(chunk ?? "", []);
      read(graph, chunk ?? "", `export function load(pool, place) { pool.spawn(place); }\n`);
    }
    graph.finish((uses) => resolveFeatures(planFeatures(), uses));
    return ["scenePreload", "sceneHistory", "actorPlace3d"].map((name) => graph.values.get(name));
  });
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

describe("gwen:features reach — other builds", { timeout: TIMEOUT }, () => {
  it("treeshake false counts every use", async () => {
    game.write("main.js", IDLE);
    const shaken = await buildGame(game);
    const whole = await buildGame(game, { treeshake: false });
    expect([shaken.flag("scenePreload"), whole.flag("scenePreload")]).toEqual([false, true]);
    // Blind to the PURE mark, the bundler keeps the call: it runs when the module loads.
    game.pkg("made", {
      "index.js": `${PRELOAD}export const a = 1;\nfunction make() { onPreload(() => {}); }\nexport const v = /* @__PURE__ */ make();\n`,
    });
    game.write("main.js", `import { a } from "made";\nglobalThis.x = a;\n`);
    const flags: unknown[] = [];
    for (const treeshake of [{}, { annotations: false }] as const) {
      flags.push((await buildGame(game, { treeshake })).flag("scenePreload"));
    }
    expect(flags).toEqual([false, true]);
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
    // The package is not read again. `glue` keeps `sceneHistory` on, the chunk `actorPlace3d`.
    expect(rebuilds()).toEqual([
      [false, true, true],
      [true, true, true],
      [false, true, true],
    ]);
  });

  it("a late reach of a left out feature fails", async () => {
    game.write("main.js", IDLE);
    game.write("late.js", `import { hold } from "kit";\nhold();\n`);
    const alone = await buildGame(game);
    const late = await buildGame(game, { plugins: [emitLate("late.js")] });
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

  it("a late reach of a doubt of a left out feature fails", async () => {
    game.pkg("world", {
      "index.js": `export const other = () => 1;\nexport function load(pool, place) { pool.spawn(place); }\n`,
    });
    game.write(
      "main.js",
      `import "./reader.js";\nimport { other } from "world";\nglobalThis.x = other;\n`,
    );
    game.write("late.js", `import { load } from "world";\nload(globalThis.a, globalThis.b);\n`);
    // A doubt the late module has itself passes, as before.
    game.write("own.js", `globalThis.go = (pool, place) => pool.spawn(place);\n`);
    const late = await buildGame(game, { plugins: [emitLate("late.js")] });
    const own = await buildGame(game, { plugins: [emitLate("own.js")] });
    const fixed = await buildGame(game, {
      plugins: [emitLate("late.js")],
      features: { actorPlace3d: false },
    });
    const left = /node_modules\/world\/index\.js:2 uses .*"actorPlace3d" feature was left out/;
    expect({
      late: late.errors,
      own: [own.errors, own.flag("actorPlace3d")],
      fixed: [fixed.errors, fixed.warnings],
    }).toEqual({
      late: [{ code: "VITE:FEATURE_OFF", message: expect.stringMatching(left) }],
      own: [[], false],
      fixed: [[], [expect.stringContaining('"actorPlace3d" is false')]],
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
