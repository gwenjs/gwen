/** `src` is read beside `gwen.config.ts`, also when `vite.root` names another folder (#2337). */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createLogger,
  searchForWorkspaceRoot,
  type HotPayload,
  type InlineConfig,
  type Plugin,
  type ServerOptions,
  type ViteDevServer,
} from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gwen } from "../src/index.js";
import type { GwenFeaturesApi } from "../src/plugins/features.js";
import { gwenActorPlugin } from "../src/plugins/actor.js";
import { gwenLayoutPlugin } from "../src/plugins/layout.js";
import { gwenLocalModulesPlugin } from "../src/plugins/local-modules.js";
import { gwenLocalPluginsPlugin } from "../src/plugins/local-plugins.js";
import { gwenTweenPlugin } from "../src/plugins/tween.js";
import { TIMEOUT, WAIT, textOf, write } from "./dev-restart-helpers.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const ENTRY = "\0/@gwenjs/gwen-entry";
const SCENES = "\0/@gwenjs/gwen-scenes";
const PAGE = '<!doctype html><script type="module" src="/@gwenjs/gwen-entry"></script>';

/** A save seen late writes again, but not while the restart runs. */
const SAVED = { timeout: 30_000, interval: 2_000 };

const games: string[] = [];
const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const game of games.splice(0)) rmSync(game, { recursive: true, force: true });
});

/** A scene written as a class: it needs no import. */
const scene = (name: string): string => `export class Scene { name = "${name}"; }\n`;

interface GameOptions {
  /** `vite.root`, from the folder of the game. `null`: no `vite.root`. */
  readonly root?: string | null;
  /** More keys of `gwen.config.ts`, then of its `vite`. */
  readonly keys?: string;
  readonly vite?: string;
}

function config(game: string, { root = "web", keys = "", vite = "" }: GameOptions): string {
  const named = root === null ? "" : `root: ${JSON.stringify(join(game, root))}, `;
  return `export default { ${keys} vite: { ${named}${vite} } };\n`;
}

/** A game in a folder of its own, with a scene `main` and the workspace core. */
function game(files: Readonly<Record<string, string>> = {}, options: GameOptions = {}): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), "gwen-src-root-")));
  games.push(made);
  mkdirSync(join(made, "web"));
  mkdirSync(join(made, "node_modules/@gwenjs"), { recursive: true });
  symlinkSync(join(REPO, "packages/core"), join(made, "node_modules/@gwenjs/core"));
  const all = { "src/scenes/main.ts": scene("main"), ...files };
  for (const [file, text] of Object.entries(all)) write(made, file, text);
  write(made, "gwen.config.ts", config(made, options));
  return made;
}

/** A symbolic link to the folder `made`: the game opened through it. */
function linked(made: string): string {
  const link = `${made}-link`;
  symlinkSync(made, link);
  games.push(link);
  return link;
}

/** A listening dev server of `root`, as the CLI makes it. */
async function open(root: string, more: readonly Plugin[] = [], options: ServerOptions = {}) {
  const logs: string[] = [];
  const logger = createLogger("silent");
  logger.info = (message) => void logs.push(message);
  logger.error = (message) => void logs.push(message);
  const server = await createServer({
    root,
    configFile: false,
    customLogger: logger,
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null, ...options },
    plugins: [...gwen({ root }), ...more, withoutPrebundle()],
  });
  servers.push(server);
  await server.listen();
  return { server, logs };
}

/** Files served from outside `web`: what Vite allows is not checked here. */
const UNCHECKED: ServerOptions = { fs: { strict: false } };
/** A real watcher. */
const WATCHED: ServerOptions = { watch: {} };

/** Every file and folder the watcher holds. */
const watched = (server: ViteDevServer): string[] =>
  Object.entries(server.watcher.getWatched()).flatMap(([folder, names]) =>
    names.map((name) => join(folder, name)),
  );

const localModule = (version: number): string =>
  `export default { meta: { name: "local" }, setup() {} }; // ${version}\n`;

/** The `reason` of a reload payload, or "" when the payload has none. */
function reasonOf(payload: HotPayload): string {
  const data: unknown = payload.type === "custom" ? payload.data : undefined;
  if (typeof data !== "object" || data === null || !("reason" in data)) return "";
  return typeof data.reason === "string" ? data.reason : "";
}

/** Holds every reload reason of a server. A restart gives it a new `ws`: each one is wrapped. */
function hearing(reasons: string[]): Plugin {
  return {
    name: "test:reload-reasons",
    configureServer(server) {
      const send = server.ws.send.bind(server.ws);
      server.ws.send = (payload: HotPayload) => {
        reasons.push(reasonOf(payload));
        send(payload);
      };
    },
  };
}

const load = async (server: ViteDevServer, id: string): Promise<string> =>
  textOf(await server.pluginContainer.load(id));

async function get(server: ViteDevServer, path: string) {
  const address = server.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  const answer = await fetch(`http://127.0.0.1:${address.port}${path}`);
  return { status: answer.status, body: await answer.text() };
}

const HERO = `import { defineActor, definePrefab } from "@gwenjs/core/actor";
const Prefab = definePrefab([]);
export default defineActor(Prefab, () => ({}));
`;

/** What the dev server says of the default actor of `src/actors/<name>.ts` of the game at `root`. */
async function actorOf(root: string, name = "hero") {
  const { server } = await open(root, [gwenActorPlugin({ actors: {} })], UNCHECKED);
  const served = textOf(await server.transformRequest(join(root, `src/actors/${name}.ts`)));
  return {
    listed: await load(server, "\0virtual:gwen/actors"),
    named: /__gwenRan\(import\.meta\.hot, __gwenRun, (.*)\);/.exec(served)?.[1] ?? "not named",
  };
}

const ADDRESSED = {
  keys: 'globalCss: ["./src/a.css"], plugins: [{ src: "./src/own/p", export: "P" }],',
};
const ADDRESS_FILES = {
  "src/a.css": "",
  "src/own/p.ts": 'export const P = () => ({ name: "p" });\n',
};

/** The addresses of the CSS, of the plugin and of the scene that the entry and scenes hold. */
async function addresses(server: ViteDevServer): Promise<string[]> {
  const entry = await load(server, ENTRY);
  const scenes = await load(server, SCENES);
  return [
    /import "([^"]*a\.css)";/.exec(entry)?.[1] ?? "no css",
    /from "([^"]*own\/p)";/.exec(entry)?.[1] ?? "no plugin",
    /from "([^"]*main\.ts)";/.exec(scenes)?.[1] ?? "no scene",
  ];
}

describe("src is read beside gwen.config.ts", { timeout: TIMEOUT }, () => {
  it("actor named", async () => {
    const files = { "src/actors/hero.ts": HERO };
    const plain = await actorOf(game(files, { root: null }));
    const root = game(files);
    const moved = await actorOf(root);
    expect(moved.listed).toContain(`import('${join(root, "src/actors/hero.ts")}')`);
    expect(plain.named).toMatch(/^"src\/actors\/hero\.ts", \["hero-\w{4}"\]$/);
    expect(moved.named).toBe(plain.named);
  });

  it("layout, easing listed", async () => {
    const root = game({
      "src/layouts/hud.ts": `import { defineLayout } from "@gwenjs/core/actor";
export const Hud = defineLayout(() => {});
`,
      "src/fx.ts": `import { useTween } from "@gwenjs/core/tween";
useTween({ easing: "easeOutQuad" });
`,
      "src/modules/score.ts": "export default { meta: {}, setup() {} };\n",
      "src/plugins/audio.ts": 'export default () => ({ name: "audio" });\n',
    });
    const { server } = await open(root, [
      gwenLayoutPlugin({ layout: {} }),
      gwenTweenPlugin(),
      gwenLocalModulesPlugin({}),
      // Before the one of `gwen()`, which takes the folder from an option.
      { ...gwenLocalPluginsPlugin({}), enforce: "pre" },
    ]);
    expect(await load(server, "\0virtual:gwen/layouts")).toContain(
      `'Hud': () => import('${join(root, "src/layouts/hud.ts")}')`,
    );
    expect(await load(server, "\0virtual:gwen/used-easings")).toContain('["easeOutQuad"]');
    expect(await load(server, "\0virtual:gwen/local-modules")).toContain("local:score");
    expect(await load(server, "\0virtual:gwen/local-plugins")).toContain(
      `from '${join(root, "src/plugins/audio.ts")}'`,
    );
  });

  it("game types", async () => {
    const root = game({
      "src/hooks.ts": `import { defineHooks } from "@gwenjs/core";
export const hooks = defineHooks<{ "game:over": () => void }>();
`,
    });
    await open(root);
    const types = join(root, ".gwen/types");
    await vi.waitFor(() => {
      expect(existsSync(types) ? readdirSync(types) : []).toEqual(
        expect.arrayContaining([
          "auto-imports.d.ts",
          "hooks.d.ts",
          "scenes.d.ts",
          "wasm-modules.d.ts",
        ]),
      );
    }, WAIT);
    expect(existsSync(join(root, "web/.gwen"))).toBe(false);
  });

  it("game manifest", async () => {
    const root = game({ "dist/gwen-manifest.json": '{ "from": "the game" }' });
    const { server } = await open(root);
    expect(await load(server, "\0virtual:gwen-manifest")).toContain('"the game"');
  });

  it("feature kept", async () => {
    const root = game({ "web/index.html": PAGE });
    const plugins = gwen({ root });
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins,
      build: { write: false },
    });
    const api: GwenFeaturesApi | undefined = plugins.find(
      (plugin) => plugin.name === "gwen:features",
    )?.api;
    expect(api?.flags().get("scenes")).toBe(true);
  });

  it("auto import in src", async () => {
    const root = game({ "src/systems/tick.ts": "export const tick = defineSystem(() => {});\n" });
    const { server } = await open(root, [], UNCHECKED);
    const served = textOf(await server.transformRequest(join(root, "src/systems/tick.ts")));
    expect(served).toMatch(/import \{ defineSystem \} from/);
  });

  it("importer named", async () => {
    const root = game({ "src/systems/tick.ts": 'import "#gwen/nothing";\n' });
    const { server } = await open(root, [], UNCHECKED);
    await expect(server.transformRequest(join(root, "src/systems/tick.ts"))).rejects.toMatchObject({
      code: "VITE:CONTRACT_ENTRY_MISSING",
      message: expect.stringContaining('"#gwen/nothing", imported by src/systems/tick.ts, has no'),
    });
  });

  it("gwen page", async () => {
    const root = game({ ".gwen/index.html": "<!doctype html><p>page of the game</p>" });
    const { server } = await open(root);
    expect((await get(server, "/")).body).toContain("page of the game");
  });

  it("two games", async () => {
    const one = game({ "src/scenes/main.ts": scene("one"), "src/actors/a.ts": "" });
    const two = game({ "src/scenes/main.ts": scene("two"), "src/actors/b.ts": "" }, { root: null });
    const first = await open(one, [gwenActorPlugin({ actors: {} })]);
    const second = await open(two, [gwenActorPlugin({ actors: {} })]);
    const held = async ({ server }: { server: ViteDevServer }) => [
      /register\(new __gwenScene_\w+/.test(await load(server, SCENES)),
      /from "([^"]*)";/.exec(await load(server, SCENES))?.[1],
      /import\('([^']*)'\)/.exec(await load(server, "\0virtual:gwen/actors"))?.[1],
    ];
    expect(await held(first)).toEqual([
      true,
      join(one, "src/scenes/main.ts"),
      join(one, "src/actors/a.ts"),
    ]);
    expect(await held(second)).toEqual([true, "/src/scenes/main.ts", join(two, "src/actors/b.ts")]);
  });

  it("entry addresses", async () => {
    const plain = await open(game(ADDRESS_FILES, { ...ADDRESSED, root: null }));
    expect(await addresses(plain.server)).toEqual([
      "/src/a.css",
      "/src/own/p",
      "/src/scenes/main.ts",
    ]);

    const root = game(ADDRESS_FILES, ADDRESSED);
    const moved = await open(root);
    expect(await addresses(moved.server)).toEqual([
      `/@fs${join(root, "src/a.css")}`,
      join(root, "src/own/p"),
      join(root, "src/scenes/main.ts"),
    ]);
  });

  it("root is src", async () => {
    const { server } = await open(game(ADDRESS_FILES, { ...ADDRESSED, root: "src" }));
    expect(await addresses(server)).toEqual(["/a.css", "/own/p", "/scenes/main.ts"]);
  });

  it("sibling css", async () => {
    const root = game({ "web-theme/a.css": "" }, { keys: 'globalCss: ["./web-theme/a.css"],' });
    const { server } = await open(root);
    expect(await load(server, ENTRY)).toContain(`import "/@fs${join(root, "web-theme/a.css")}";`);
  });

  it("refused restart", async () => {
    const root = game(
      {
        ...ADDRESS_FILES,
        ".gwen/index.html": "<!doctype html><p>page of the game</p>",
        "src/index.html": "<!doctype html><p>page of the refused root</p>",
      },
      ADDRESSED,
    );
    const { server, logs } = await open(root);
    const answers = async () => ({
      page: (await get(server, "/")).body,
      scenes: await load(server, SCENES),
      addresses: await addresses(server),
    });
    const before = await answers();
    expect(before.addresses).toContain(join(root, "src/scenes/main.ts"));

    const late = 'plugins: [{ name: "x", configureServer() { throw new Error("late"); } }],';
    write(root, "gwen.config.ts", config(root, { ...ADDRESSED, root: "src", vite: late }));
    await server.restart();
    expect(logs).toContain("server restart failed");
    expect(await answers()).toEqual(before);
  });

  it("linked actor", async () => {
    for (const vite of [null, "web"]) {
      const made = game({ "src/actors/hero.ts": HERO }, { root: vite });
      const { listed, named } = await actorOf(linked(made));
      expect(listed).toContain(
        vite === null ? "/src/actors/hero.ts" : join(made, "src/actors/hero.ts"),
      );
      expect(named).toMatch(/^"src\/actors\/hero\.ts", \["hero-\w{4}"\]$/);
    }
  });

  it("linked barrel", async () => {
    const files = {
      "src/define.ts": 'export { defineActor } from "@gwenjs/core/actor";\n',
      "src/actors/hero.ts": HERO.replace("defineActor, ", "").concat(
        'import { defineActor } from "../define";\n',
      ),
    };
    for (const vite of [null, "web"]) {
      const { named } = await actorOf(linked(game(files, { root: vite })));
      expect(named).toMatch(/^"src\/actors\/hero\.ts", \["hero-\w{4}"\]$/);
    }
  });

  it("linked addresses", async () => {
    const through = async (options: GameOptions) => {
      const made = game(ADDRESS_FILES, { ...ADDRESSED, ...options });
      const { server } = await open(linked(made));
      return { made, held: await addresses(server) };
    };
    const plain = ["/src/a.css", "/src/own/p", "/src/scenes/main.ts"];
    expect((await through({ root: null })).held).toEqual(plain);
    const preserved = { root: null, vite: "resolve: { preserveSymlinks: true }," };
    expect((await through(preserved)).held).toEqual(plain);
    const { made, held } = await through({});
    expect(held).toEqual([
      `/@fs${join(made, "src/a.css")}`,
      join(made, "src/own/p"),
      join(made, "src/scenes/main.ts"),
    ]);
  });

  it("linked local plugin, config saved", async () => {
    const made = game(
      { "src/plugins/audio.ts": 'export default () => ({ name: "audio" });\n' },
      { root: null },
    );
    const root = linked(made);
    const { server, logs } = await open(root, [], { watch: {} });
    expect(await load(server, "\0virtual:gwen/local-plugins")).toContain(
      `from '${join(made, "src/plugins/audio.ts")}'`,
    );
    // The watcher may not be ready at the first write: each try writes a new text
    let saved = 0;
    await vi.waitFor(() => {
      saved += 1;
      write(root, "gwen.config.ts", `${config(made, { root: null })}// ${saved}\n`);
      expect(logs).toContain("server restarted.");
    }, SAVED);
  });

  it("game watch list", async () => {
    const files = {
      "plugins/a.ts": 'export default () => ({ name: "a" });\n',
      "mods/m.ts": "export default { meta: {}, setup() {} };\n",
      "node_modules/pkg/index.js": "",
      "dist/out.js": "",
    };
    const keys = 'localPluginsDir: "./plugins", localModulesDir: "./mods",';
    const root = game(files, { keys });
    const { server } = await open(root, [], WATCHED);
    const wanted = ["gwen.config.ts", "src/scenes/main.ts", "plugins/a.ts", "mods/m.ts"];
    await vi.waitFor(() => {
      expect(watched(server)).toEqual(
        expect.arrayContaining(wanted.map((file) => join(root, file))),
      );
    }, WAIT);
    const left = [join(root, "node_modules"), join(root, "dist")];
    const held = watched(server).filter((path) => left.some((folder) => path.startsWith(folder)));
    expect(held).toEqual([]);

    // No `vite.root`, even through a link: the watch of Vite alone. A modules folder out of the
    // game shows it: only GWEN can give that folder to the watcher.
    const out = realpathSync(mkdtempSync(join(tmpdir(), "gwen-src-root-mods-")));
    games.push(out);
    write(out, "m.ts", "export default { meta: {}, setup() {} };\n");
    const outside = `localModulesDir: "../${basename(out)}",`;
    const plain = await open(linked(game({}, { keys: outside, root: null })), [], WATCHED);
    const scene = join(plain.server.config.root, "src/scenes/main.ts");
    await vi.waitFor(() => {
      expect(watched(plain.server)).toContain(scene);
    }, WAIT);
    expect(watched(plain.server).filter((path) => path.startsWith(out))).toEqual([]);
  });

  it("module restarts", async () => {
    const root = game({ "src/modules/local.ts": localModule(0) });
    const { logs } = await open(root, [], WATCHED);
    let version = 0;
    await vi.waitFor(() => {
      write(root, "src/modules/local.ts", localModule(++version));
      expect(logs).toContain("server restarted.");
    }, SAVED);
  });

  it("reload names src", async () => {
    const root = game({ "src/modules/local.ts": localModule(0) });
    const reasons: string[] = [];
    await open(root, [hearing(reasons)], WATCHED);

    write(root, "src/plugins/late.ts", 'export default () => ({ name: "late" });\n');
    await vi.waitFor(() => {
      expect(reasons).toContain("src/plugins/late.ts was added");
    }, WAIT);
    let version = 0;
    await vi.waitFor(() => {
      write(root, "src/modules/local.ts", localModule(++version));
      expect(reasons).toContain("src/modules/local.ts changed");
    }, SAVED);
  });

  it("reload names src after a restart", async () => {
    const root = game({ "src/modules/local.ts": localModule(0) });
    const reasons: string[] = [];
    const { logs } = await open(root, [hearing(reasons)], WATCHED);

    // The watcher may not be ready at the first write: each try writes a new text
    let saved = 0;
    await vi.waitFor(() => {
      saved += 1;
      write(root, "gwen.config.ts", `${config(root, {})}// ${saved}\n`);
      expect(logs).toContain("server restarted.");
    }, SAVED);
    let version = 0;
    await vi.waitFor(() => {
      write(root, "src/modules/local.ts", localModule(++version));
      expect(reasons).toContain("src/modules/local.ts changed");
    }, SAVED);
  });

  it("fs allow", async () => {
    const files = { "src/raw.bin": "raw", "web/package.json": '{ "name": "web" }' };
    /** The list of a dev server with no GWEN: the default of Vite. */
    const allowed = async (options: InlineConfig): Promise<string[]> => {
      const server = await createServer({
        configFile: false,
        logLevel: "silent",
        optimizeDeps: { noDiscovery: true },
        server: { watch: null, middlewareMode: true, hmr: false },
        ...options,
      });
      servers.push(server);
      return server.config.server.fs.allow;
    };

    const root = game(files);
    const { server } = await open(root);
    // The address Vite writes for `new URL("./raw.bin", import.meta.url)` of a file of `src`.
    expect((await get(server, `/@fs${join(root, "src/raw.bin")}`)).status).toBe(200);
    const fallback = searchForWorkspaceRoot(join(root, "web"));
    expect(server.config.server.fs.allow).toEqual(expect.arrayContaining([fallback, root]));

    const listed = game(files, { vite: 'server: { fs: { allow: ["./listed"] } },' });
    const written = (await open(listed)).server.config.server.fs.allow;
    expect(written).toContain(join(listed, "web/listed"));
    expect(written).not.toContain(listed);

    const plain = linked(game(files, { root: null }));
    expect((await open(plain)).server.config.server.fs.allow).toEqual(
      await allowed({ root: plain }),
    );
  });

  it("docs say what dev watches and serves", () => {
    for (const [file, watches, serves] of [
      ["docs/advanced/vite-config.md", "watches", "serves"],
      ["docs/fr/advanced/vite-config.md", "surveille", "sert"],
    ] as const) {
      const section = readFileSync(join(REPO, file), "utf8")
        .split("\n## ")
        .find((each) => each.includes("{#vite-root}"));
      for (const said of [watches, serves, "`gwen.config.ts`", "`src`", "`server.fs.allow`"]) {
        expect(section, file).toContain(said);
      }
    }
  });

  it("docs say vite.root", () => {
    const read = (file: string): string => readFileSync(join(REPO, file), "utf8");
    for (const page of ["advanced/vite-config.md", "api/vite.md"]) {
      for (const file of [`docs/${page}`, `docs/fr/${page}`]) {
        for (const said of ["`vite.root`", "`web/src/scenes`", "`.gwen`", "`public`"]) {
          expect(read(file), file).toContain(said);
        }
      }
    }
    const source = read("packages/vite/src/index.ts").split("\n");
    for (const code of ["HMR_SCENE_SET_CHANGED", "HMR_MODULE_CHANGED", "HMR_CONFIG_CHANGED"]) {
      const line = source.findIndex((each) => each.includes(`ViteErrorCodes.${code},`)) + 1;
      for (const file of ["docs/api/vite.md", "docs/fr/api/vite.md"]) {
        const row = read(file)
          .split("\n")
          .find((each) => each.startsWith("| [`VITE:") && each.includes(`VITE:${code}\``));
        expect(row, `${file} ${code}`).toContain(`packages/vite/src/index.ts:${line}\``);
      }
    }
  });
});
