/**
 * The `definers` of the modules of a game, through `gwen()` (#2068): a real `gwen.config.ts`, a
 * real dev server and a real `vite build`. A definer that is surely wrong stops both.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { createLogger, type Plugin, type UserConfig, type ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import {
  built,
  configOf,
  INSTALLED,
  lines,
  LINKED,
  openGame,
  removeGames,
  write,
} from "./definer-helpers.js";
import { kitFiles, moduleFile } from "./definer-kit.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const TIMEOUT = 120_000;

const enemy = { call: "defineEnemy", from: "acme-kit", makes: "actor", takesName: true };
const boss = { ...enemy, call: "defineBoss" };
const nope = { ...enemy, call: "defineNope" };
const nowhere = { ...enemy, from: "nowhere-kit" };
/** A linked kit with no `./module`: the config of the game declares its definers. */
const PLAIN = kitFiles(LINKED, null);

/** The head of the line an error gives for `nope` of the module `module`. */
function wrongCall(module: string): string {
  return `"${module}.definers.0.call" expected a name that "acme-kit" exports: repair "definers" of module "${module}", received "acme-kit" does not export "defineNope". It exports `;
}

function wrongCallIssue(module: string) {
  return {
    path: `${module}.definers.0.call`,
    expected: `a name that "acme-kit" exports: repair "definers" of module "${module}"`,
    received: expect.stringContaining('"acme-kit" does not export "defineNope". It exports '),
    owner: module,
  };
}

const CONFIG_FILES = ["gwen.config.mjs", "gwen.config.ts"] as const;

/** A game whose only config file, `file`, declares the wrong definer `nope`. */
function wrongGame(file: (typeof CONFIG_FILES)[number]): string {
  const root = openGame({ ...PLAIN, [file]: configOf({ game: [nope] }) });
  if (file !== "gwen.config.ts") rmSync(join(root, "gwen.config.ts"));
  return root;
}

const servers: ViteDevServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  removeGames();
});

interface Served {
  readonly plugins?: readonly Plugin[];
  readonly config?: UserConfig;
  /** Leaves the dependency optimizer of Vite on. */
  readonly prebundle?: boolean;
}

/** A dev server of the game, and the code it serves for one file. */
async function served(root: string, { plugins = [], config = {}, prebundle }: Served = {}) {
  const errors: string[] = [];
  const logger = createLogger("silent");
  logger.error = (message) => {
    errors.push(stripVTControlCharacters(message));
  };
  const server = await createServer({
    optimizeDeps: { noDiscovery: true },
    ...config,
    configFile: false,
    root,
    customLogger: logger,
    appType: "custom",
    plugins: [gwen({ root }), ...plugins, ...(prebundle === true ? [] : [withoutPrebundle()])],
    server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
  });
  servers.push(server);
  const code = async (file: string): Promise<string> =>
    (await server.environments.client.transformRequest(`/${file}`))?.code ?? "";
  return { server, errors, code };
}

/** "" when the dev server starts, else what stops it. */
async function startOf(root: string, options?: Served) {
  try {
    await served(root, options);
    return "";
  } catch (error) {
    if (typeof error !== "object" || error === null || !("code" in error)) throw error;
    const issues: unknown = "issues" in error ? error.issues : undefined;
    const message = "message" in error ? String(error.message) : "";
    return { code: error.code, issues, message };
  }
}

/** A production build of `src/main.ts` of the game. */
function buildOf(root: string, { plugins = [], config = {} }: Served = {}) {
  write(root, "src/main.ts", "export {};\n");
  return built({
    ...config,
    root,
    plugins: [gwen({ root }), ...plugins],
    build: { write: false, rolldownOptions: { input: join(root, "src/main.ts") } },
  });
}

describe("definers of a game", { timeout: TIMEOUT }, () => {
  it("restart takes or keeps definers", async () => {
    const uses = (call: string, name: string): string =>
      lines(`import { ${call} } from "acme-kit";`, `export const ${name} = ${call}({});`);
    const root = openGame({
      ...PLAIN,
      "gwen.config.ts": configOf({ game: [enemy] }),
      "src/a.ts": uses("defineEnemy", "A"),
      "src/b.ts": uses("defineBoss", "B"),
      "src/c.ts": uses("defineBoss", "C"),
    });
    const { server, code, errors } = await served(root);

    expect(await code("src/a.ts")).toContain('defineEnemy("A"');
    write(root, "gwen.config.ts", configOf({ game: [boss] }));
    await server.restart();
    expect(await code("src/b.ts")).toContain('defineBoss("B"');
    write(root, "gwen.config.ts", configOf({ game: [nope] }));
    await server.restart();

    expect(errors.join("\n")).toContain(wrongCall("game"));
    expect(await code("src/c.ts")).toContain('defineBoss("C"');
  });

  it("a restart writes the hook types of the new config", async () => {
    // The check runs each `buildStart` before the new server takes the place of the old one.
    const config = (setup: string): string =>
      lines(
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        `export default { modules: [defineGwenModule({ meta: { name: "game" }, definers: ${JSON.stringify([enemy])}, setup(_options, kit) { ${setup} } })] };`,
      );
    const root = openGame({
      ...PLAIN,
      "gwen.config.ts": config(""),
      "src/hooks.ts": "export const Game = gameHooks({});\n",
    });
    const { server } = await served(root);

    const alias = '{ name: "defineHooks", from: "@gwenjs/core", as: "gameHooks" }';
    write(root, "gwen.config.ts", config(`kit.addAutoImports([${alias}]);`));
    await server.restart();

    const types = join(root, ".gwen/types/hooks.d.ts");
    expect(existsSync(types) ? readFileSync(types, "utf8") : "").toContain("Game");
  });

  it("wrong call stops build and dev", async () => {
    const root = openGame({ ...PLAIN, "gwen.config.ts": configOf({ game: [nope] }) });

    const build = await buildOf(root);
    const dev = await startOf(root);

    expect(build.message).toContain(wrongCall("game"));
    expect(build.code).toBe("APP:CONFIG_INVALID");
    expect(dev).toMatchObject({ code: "APP:CONFIG_INVALID", issues: [wrongCallIssue("game")] });
    expect(dev).toHaveProperty("message", expect.stringContaining(wrongCall("game")));
  });

  it("a build names the config file of the game", async () => {
    for (const file of CONFIG_FILES) {
      const root = wrongGame(file);

      const build = await buildOf(root);

      expect(build.message).toContain(`Invalid gwen.config (${join(root, file)}):`);
      expect(build.message).toContain(wrongCall("game"));
    }
  });

  it("the start of dev names the config file of the game", async () => {
    for (const file of CONFIG_FILES) {
      const root = wrongGame(file);

      const dev = await startOf(root);

      const head = `Invalid gwen.config (${join(root, file)}):`;
      expect(dev).toHaveProperty("message", expect.stringContaining(head));
      expect(dev).toHaveProperty("issues", [wrongCallIssue("game")]);
    }
  });

  it("all wrong ones in one error", async () => {
    const root = openGame({
      ...PLAIN,
      "gwen.config.ts": configOf({ first: [nope], second: [nowhere] }),
    });
    const second = {
      path: "second.definers.0.from",
      expected: 'an import source that resolves: repair "definers" of module "second"',
      received: '"nowhere-kit" resolves to nothing.',
      owner: "second",
    };

    const build = await buildOf(root);
    const dev = await startOf(root);

    expect(dev).toMatchObject({ issues: [wrongCallIssue("first"), second] });
    expect(build.message).toContain(wrongCall("first"));
    expect(build.message).toContain(`"${second.path}" expected ${second.expected}`);
  });

  it("pre-bundled kit has no error", async () => {
    const root = openGame({
      ...kitFiles(INSTALLED),
      "gwen.config.ts": 'import kit from "acme-kit/module";\nexport default { modules: [kit] };\n',
      "src/scenes/cave.ts": lines(
        'import { defineLevel } from "acme-kit";',
        'export const Cave = defineLevel("Cave", () => {});',
      ),
    });
    const cacheDir = join(root, "node_modules/.vite");
    const options: Served = {
      prebundle: true,
      config: { cacheDir, optimizeDeps: { include: ["acme-kit"] } },
    };
    /** One dev server on the cache folder: what stops it, and the file it serves the scene with. */
    const visit = async () => {
      try {
        const { server, code } = await served(root, options);
        const scene = await code("src/scenes/cave.ts");
        // The optimizer writes beside the requests: the cache is there once the file is.
        await expect.poll(() => existsSync(join(cacheDir, "deps/acme-kit.js"))).toBe(true);
        await server.close();
        return { failure: "", prebundled: scene.includes("/.vite/deps/acme-kit.js") };
      } catch (error) {
        return { failure: String(error), prebundled: false };
      }
    };

    expect(existsSync(cacheDir)).toBe(false);
    const cold = await visit();
    const warm = await visit();

    expect({ cold, warm }).toEqual({
      cold: { failure: "", prebundled: true },
      warm: { failure: "", prebundled: true },
    });
    expect(readFileSync(join(root, ".gwen/types/scenes.d.ts"), "utf8")).toContain('"Cave"');
  });

  it("only a wrong linked kit is refused", async () => {
    const linked = { ...PLAIN, "gwen.config.ts": configOf({ game: [nope] }) };
    const from = (source: string) => ({
      ...PLAIN,
      "gwen.config.ts": configOf({ game: [{ ...enemy, from: source }] }),
    });
    // Resolves only once its own `buildStart` has run.
    let ready = false;
    const byPlugin = (root: string): Plugin => ({
      name: "game:kit-by-plugin",
      async buildStart() {
        await new Promise((done) => setTimeout(done, 20));
        ready = true;
      },
      resolveId(id) {
        if (!ready) return null;
        if (id === "virtual:levels") return "\0virtual:levels";
        return id === "levels-by-plugin" ? join(root, LINKED, "dist/index.js") : null;
      },
    });
    const pluginRoot = (source: string) => {
      const root = openGame(from(source));
      ready = false;
      return { root, options: { plugins: [byPlugin(root)] } };
    };
    const aliasRoot = openGame(from("@levels/kit"));
    const alias = { "@levels/kit": join(aliasRoot, LINKED, "dist/index.js") };
    const aliased = { config: { resolve: { alias } } };

    const codeOf = async (root: string, options?: Served) => {
      const dev = await startOf(root, options);
      return dev === "" ? "" : dev.code;
    };
    const virtual = pluginRoot("virtual:levels");
    const dev = {
      linked: await codeOf(openGame(linked)),
      included: await codeOf(openGame(linked), {
        prebundle: true,
        config: { optimizeDeps: { include: ["acme-kit"] } },
      }),
      virtual: await codeOf(virtual.root, virtual.options),
    };
    const file = pluginRoot("levels-by-plugin");
    const passes = {
      file: await codeOf(file.root, file.options),
      alias: await codeOf(aliasRoot, aliased),
      installed: await codeOf(
        openGame({ ...kitFiles(INSTALLED, null), "gwen.config.ts": configOf({ game: [nope] }) }),
      ),
    };
    ready = false;
    const build = {
      file: (await buildOf(file.root, file.options)).message,
      alias: (await buildOf(aliasRoot, aliased)).message,
    };

    expect(dev).toEqual({
      linked: "APP:CONFIG_INVALID",
      included: "APP:CONFIG_INVALID",
      virtual: "",
    });
    expect(passes).toEqual({ file: "", alias: "", installed: "" });
    expect(build).toEqual({ file: "", alias: "" });
  });

  it("hidden brought kit is no error", async () => {
    // pnpm keeps a dependency of a kit beside the kit: the game does not see `acme-kit-b`.
    const kitA = "node_modules/acme-kit-a";
    const kitB = `${kitA}/node_modules/acme-kit-b`;
    const manifest = (name: string): string =>
      JSON.stringify({ name, type: "module", exports: { "./module": "./module.js" } });
    const files = {
      ...PLAIN,
      [`${kitA}/package.json`]: manifest("acme-kit-a"),
      [`${kitA}/module.js`]: lines(
        'import { defineGwenModule } from "@gwenjs/kit/module";',
        'import b from "acme-kit-b/module";',
        'export default defineGwenModule({ meta: { name: "acme-kit-a" }, modules: () => ({ b }), setup() {} });',
      ),
      [`${kitB}/package.json`]: manifest("acme-kit-b"),
      [`${kitB}/module.js`]: moduleFile("acme-kit-b", [{ ...enemy, from: "acme-kit-b" }]),
    };
    const alone = openGame({
      ...files,
      "gwen.config.ts": 'import a from "acme-kit-a/module";\nexport default { modules: [a] };\n',
    });
    const beside = openGame({
      ...files,
      "gwen.config.ts": configOf({ game: [nope] })
        .replace("modules: [", "modules: [a, ")
        .replace("export default", 'import a from "acme-kit-a/module";\nexport default'),
    });

    expect({ dev: await startOf(alone), build: (await buildOf(alone)).message }).toEqual({
      dev: "",
      build: "",
    });
    const refused = await startOf(beside);
    expect(refused).toHaveProperty("issues", [wrongCallIssue("game")]);
  });

  it("only a declared definer is resolved", async () => {
    /** The sources resolved from `gwen.config.ts` by a dev server, then by a build. */
    const resolvedOf = async (config: string) => {
      const root = openGame({ ...PLAIN, "gwen.config.ts": config });
      const asked: string[] = [];
      const record: Plugin = {
        name: "game:record",
        enforce: "pre",
        resolveId(id, importer) {
          if (importer === join(root, "gwen.config.ts")) asked.push(id);
          return null;
        },
      };
      await served(root, { plugins: [record] });
      const dev = asked.splice(0);
      await buildOf(root, { plugins: [record] });
      return { dev, build: asked };
    };

    expect({
      none: await resolvedOf("export default {};\n"),
      declared: await resolvedOf(configOf({ game: [enemy] })),
    }).toEqual({
      none: { dev: [], build: [] },
      declared: { dev: ["acme-kit"], build: ["acme-kit"] },
    });
  });
});
