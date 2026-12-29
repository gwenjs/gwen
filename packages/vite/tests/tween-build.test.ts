/**
 * `tweens`: real builds of small games. The tween runtime ships only with a game that can run a
 * tween, and a game that has one still plays it.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// The `features` key knows `tweens` once the tween module is loaded.
import type {} from "@gwenjs/core/tween/module";
import { gwen, type GwenPluginOptions } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const packages = join(repo, "packages");
const TIMEOUT = 120_000;
/** Text only the tween runtime holds in an unminified build. */
const RUNTIME = "TWEEN_POOL_EXHAUSTED";

let base = "";
let apps = 0;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-tween-")));
  mkdirSync(join(base, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "physics2d", "physics3d", "vite"]) {
    symlinkSync(join(packages, name), join(base, "node_modules", "@gwenjs", name), "dir");
  }
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const HTML = `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`;

/** An empty app folder with a `package.json` and an `index.html`. */
function emptyApp(): string {
  const root = join(base, `app-${(apps += 1)}`);
  write(root, "package.json", `{ "name": "game", "type": "module" }`);
  write(root, "index.html", HTML);
  return root;
}

/** A copy of the sources of a game of the repository. */
function copyOf(game: string): string {
  const root = emptyApp();
  cpSync(join(repo, game, "src"), join(root, "src"), { recursive: true });
  cpSync(join(repo, game, "gwen.config.ts"), join(root, "gwen.config.ts"));
  return root;
}

interface Game {
  /** Imports of `src/ground.ts`. */
  imports?: string;
  /** Body of the actor of `src/ground.ts`. */
  body?: string;
  /** Keys of `defineConfig`, after `mainScene`. */
  config?: string;
  /** Imports of `gwen.config.ts`. */
  configImports?: string;
}

/** A game of one scene that spawns one actor. */
function game({ imports = "", body = "", config = "", configImports = "" }: Game): string {
  const root = emptyApp();
  write(
    root,
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\n${configImports}export default defineConfig({ mainScene: "main", ${config} });\n`,
  );
  write(
    root,
    "src/scenes/main.ts",
    `import { useActor } from "@gwenjs/core/actor";\nimport { defineScene, onEnter } from "@gwenjs/core/scene";\nimport { Ground } from "../ground";\nexport const Main = defineScene("main", () => {\n  const ground = useActor(Ground);\n  onEnter(() => {\n    ground.spawn();\n  });\n});\n`,
  );
  write(
    root,
    "src/ground.ts",
    `${imports}import { defineActor, definePrefab } from "@gwenjs/core/actor";\nexport const Ground = defineActor(definePrefab([]), () => {\n  ${body}\n});\n`,
  );
  return root;
}

interface Built {
  /** The error codes of a failed build, and its messages. */
  codes: unknown[];
  failure: string;
  /** The values `gwen:features` settled. */
  tweens: boolean | undefined;
  meshWorker: boolean | undefined;
  /** The tween runtime is in the chunks. */
  runtime: boolean;
  doubts: string[];
  warnings: string[];
}

type Flags = ReadonlyMap<string, boolean>;

interface FeaturesApi {
  flags(environment?: string): Flags;
  doubts(environment?: string): readonly { readonly what: string }[];
}

function isFeaturesApi(value: unknown): value is FeaturesApi {
  return typeof value === "object" && value !== null && "flags" in value && "doubts" in value;
}

/** The errors of a failed build. Vite wraps plugin errors in an aggregate. */
function errorsOf(failure: unknown): unknown[] {
  if (typeof failure !== "object" || failure === null) return [failure];
  return "errors" in failure && Array.isArray(failure.errors) ? failure.errors : [failure];
}

function codeOf(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return undefined;
  if ("pluginCode" in error) return error.pluginCode;
  return "code" in error ? error.code : undefined;
}

/** A production build. With `server`, a node build of that entry into `dist/out.mjs`. */
async function buildGame(root: string, server?: string): Promise<Built> {
  const plugins = gwen({ root });
  const warnings: string[] = [];
  const built: Built = {
    codes: [],
    failure: "",
    tweens: undefined,
    meshWorker: undefined,
    runtime: false,
    doubts: [],
    warnings,
  };
  const onLog = (level: string, log: { message: string }): void => {
    if (level === "warn") warnings.push(log.message);
  };
  try {
    const result = await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins,
      ...(server === undefined ? {} : { ssr: { noExternal: true } }),
      build:
        server === undefined
          ? { write: false, minify: false, rollupOptions: { onLog } }
          : {
              ssr: join(root, server),
              outDir: join(root, "dist"),
              minify: false,
              rollupOptions: { onLog, output: { format: "es", entryFileNames: "out.mjs" } },
            },
    });
    built.runtime = (Array.isArray(result) ? result : [result])
      .flatMap((group) => ("output" in group ? group.output : []))
      .some((item) => item.type === "chunk" && item.code.includes(RUNTIME));
  } catch (error) {
    built.codes = errorsOf(error).map(codeOf);
    built.failure = errorsOf(error).map(String).join("\n");
  }
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  if (isFeaturesApi(api)) {
    const environment = server === undefined ? "client" : "ssr";
    built.tweens = api.flags(environment).get("tweens");
    built.meshWorker = api.flags(environment).get("physics3dMeshWorker");
    built.doubts = api.doubts(environment).map((use) => use.what);
  }
  return built;
}

/** Stands for the browser entry: the same plugin, the scene, then thirty frames. */
const RUN = `import { startScenes, TweenPlugin } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { probe } from "./probe";
import { Main } from "./scenes/main";
const engine = await createEngine({ maxEntities: 16 });
try {
  await engine.use(TweenPlugin());
  await engine.startExternal();
  await startScenes(engine, (registry) => registry.register(Main), "main");
  for (let frame = 0; frame < 30; frame += 1) await engine.advance(1 / 60);
  console.log(JSON.stringify({ read: probe.read() }));
} finally {
  await engine.stop();
}
`;

/** Builds the game for node on the real WASM, runs it and gives what its probe reads. */
async function play(ground: Game): Promise<{ tweens: boolean | undefined; read: unknown }> {
  const root = game(ground);
  write(root, "src/main.ts", RUN);
  write(root, "src/probe.ts", `export const probe = { read: (): unknown => "no actor" };\n`);
  // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
  symlinkSync(join(packages, "core", "wasm"), join(root, "wasm"), "dir");
  const built = await buildGame(root, "src/main.ts");
  expect(built.failure).toBe("");
  const run = spawnSync(process.execPath, [join(root, "dist", "out.mjs")], {
    encoding: "utf8",
    timeout: 60_000,
    env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
    ),
  });
  expect(run.status, run.stderr).toBe(0);
  const out: { read?: unknown } = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "{}");
  return { tweens: built.tweens, read: out.read };
}

const TWEEN = `import { useTween } from "@gwenjs/core/tween";\n`;
const PROBE = `import { probe } from "./probe";\n`;
const START = `import { onStart } from "@gwenjs/core/actor";\n`;
const PLAY = `const fade = useTween({ duration: 0.1 });\n  onStart(() => fade?.play({ from: 0, to: 4 }));\n  probe.read = () => fade?.value;`;
const ENGINE = `import { useEngine } from "@gwenjs/core";\n`;
const INJECT = `useEngine().inject("tween:manager");`;
const SERVICE = `import { useService } from "@gwenjs/core/system";\n`;
const RENAMED = `import { useService as u } from "@gwenjs/core/system";\n`;
const MODULE = `import tween from "@gwenjs/core/tween/module";\n`;

/** What a build with the runtime, and one without it, give. */
const WITH = { failure: "", tweens: true, runtime: true };
const WITHOUT = { failure: "", tweens: false, runtime: false };

describe("tweens in a build", { timeout: TIMEOUT }, () => {
  it("a game with no tween ships no tween runtime", async () => {
    const games = [
      ["light", "packages/vite/tests/fixtures/app-light", undefined],
      ["physics2d", "packages/integration/tests/fixtures/app-physics2d", undefined],
      ["physics3d", "packages/integration/tests/fixtures/app-physics3d", false],
      ["hello-3d", "examples/hello-3d", false],
    ] as const;
    for (const [name, path, meshWorker] of games) {
      const built = await buildGame(copyOf(path));
      expect([name, built]).toMatchObject([name, { ...WITHOUT, meshWorker, doubts: [] }]);
    }
  });

  it("an easing or a setting stays out", async () => {
    const games: readonly (readonly [string, Game])[] = [
      [
        "easing",
        { imports: `import { easeInQuad } from "@gwenjs/core/tween";\n`, body: "easeInQuad(0.5);" },
      ],
      ["tween section", { config: "tween: { poolSize: 512 }" }],
      ["renamed useService, another key", { imports: RENAMED, body: `u("audio");` }],
    ];
    for (const [how, one] of games) {
      expect([how, await buildGame(game(one))]).toMatchObject([how, WITHOUT]);
    }
  });

  it("a built game plays its tween for each way of import", async () => {
    const ways = [
      ["package", TWEEN],
      ["#gwen/tween", `import { useTween } from "#gwen/tween";\n`],
      ["auto-import", ""],
    ] as const;
    for (const [how, from] of ways) {
      const played = await play({ imports: `${from}${PROBE}${START}`, body: PLAY });
      expect([how, played]).toEqual([how, { tweens: true, read: 4 }]);
    }
  });

  it("a built game runs a sequence of an actor", async () => {
    const played = await play({
      imports: `import { useSequence, useTween } from "@gwenjs/core/tween";\n${PROBE}${START}`,
      body: `const fade = useTween({ duration: 0.1 });\n  let last = "not run";\n  const sequence = useSequence([{ tween: fade, from: 0, to: 4 }, { wait: 0.05 }, () => {\n    last = "last step ran at " + fade?.value;\n  }]);\n  onStart(() => sequence.play());\n  probe.read = () => last;`,
    });
    expect(played).toEqual({ tweens: true, read: "last step ran at 4" });
  });

  it("a service reach keeps it", async () => {
    const reaches: readonly (readonly [string, Game])[] = [
      ["inject", { imports: ENGINE, body: INJECT }],
      [
        "an unreadable key",
        {
          imports: ENGINE,
          body: `const keys = { a: "tween:manager" } as const;\n  useEngine().inject(keys.a);`,
        },
      ],
      ["inject as a value", { imports: ENGINE, body: "void useEngine().inject;" }],
      ["bind", { imports: ENGINE, body: "void useEngine().inject.bind(useEngine());" }],
      [
        "destructured",
        { imports: ENGINE, body: "const { inject: get } = useEngine();\n  void get;" },
      ],
      ["renamed useService", { imports: RENAMED, body: `u("tween:manager");` }],
      ["bare useService", { imports: SERVICE, body: "const get = useService;\n  void get;" }],
      [
        "a computed member",
        { imports: ENGINE, body: `const m = "inject";\n  useEngine()[m]("tween:manager");` },
      ],
    ];
    for (const [how, one] of reaches) {
      expect([how, await buildGame(game(one))]).toMatchObject([how, WITH]);
    }
  });

  it("a listed module or a package keeps it", async () => {
    const listed: readonly (readonly [string, Game])[] = [
      [
        "tween({ poolSize })",
        { configImports: MODULE, config: "modules: [tween({ poolSize: 512 })]" },
      ],
      ["tween()", { configImports: MODULE, config: "modules: [tween()]" }],
    ];
    for (const [how, one] of listed) {
      expect([how, await buildGame(game(one))]).toMatchObject([how, WITH]);
    }
    const root = game({ imports: `import { fade } from "plug";\n`, body: "fade();" });
    write(
      root,
      "node_modules/plug/package.json",
      `{ "name": "plug", "type": "module", "exports": "./index.js" }`,
    );
    write(
      root,
      "node_modules/plug/index.js",
      `${TWEEN}export const fade = () => useTween({ duration: 1 });\n`,
    );
    expect(await buildGame(root)).toMatchObject(WITH);
  });

  it("a minified alias shadowed in a package stays out", async () => {
    const root = game({ imports: `import { run } from "plug";\n`, body: "run({ e: (n) => n });" });
    write(
      root,
      "node_modules/plug/package.json",
      `{ "name": "plug", "type": "module", "exports": "./index.js" }`,
    );
    // A library build names the import `e`, and the same letter elsewhere.
    write(
      root,
      "node_modules/plug/index.js",
      `import { useService as e } from "@gwenjs/core/system";\nconst b = (e) => e + 1;\nexport const run = (x) => {\n  const e = (n) => b(n);\n  return e(x.e(1));\n};\nexport const read = () => e("audio");\n`,
    );
    expect(await buildGame(root)).toMatchObject(WITHOUT);
  });

  it("features tweens forces the runtime on or off", async () => {
    const off = "features: { tweens: false }";
    const forced = await buildGame(game({ config: "features: { tweens: true }" }));
    expect(forced).toMatchObject(WITH);

    const used = await buildGame(
      game({ imports: TWEEN, body: "useTween({ duration: 1 });", config: off }),
    );
    expect(used.codes).toEqual(["VITE:FEATURE_OFF"]);
    expect(used.failure).toContain("src/ground.ts");

    const reached = await buildGame(game({ imports: ENGINE, body: INJECT, config: off }));
    expect(reached).toMatchObject(WITHOUT);
    expect(reached.warnings.filter((text) => text.includes(`"tweens" is false`))).toEqual([
      expect.stringContaining("src/ground.ts:"),
    ]);
  });

  it("dev defines the flag only when forced", async () => {
    const defined = async (options?: GwenPluginOptions): Promise<unknown> => {
      const server = await createServer({
        root: game({}),
        configFile: false,
        logLevel: "silent",
        plugins: [...gwen(options), withoutPrebundle()],
        server: { host: "127.0.0.1", port: 0 },
      });
      try {
        return server.config.define?.["__GWEN_TWEENS__"];
      } finally {
        await server.close();
      }
    };
    expect({
      plain: await defined(),
      off: await defined({ features: { tweens: false } }),
    }).toEqual({ plain: undefined, off: "false" });
  });
});
