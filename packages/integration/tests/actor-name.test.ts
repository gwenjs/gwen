/**
 * @file One actor name, one definition, through the real Vite plugin: a save under a dev server
 * (module runner with HMR, `virtual:gwen/hmr`, nothing flagged by hand) and a production build.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gwenVitePlugin } from "@gwenjs/vite";
import { build, createServer, createServerModuleRunner } from "vite";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const WASM = fileURLToPath(new URL("../../core/wasm/light/", import.meta.url));

const PREFAB = `import { definePrefab } from "@gwenjs/core/actor";
import { defineComponent, Types } from "@gwenjs/core";
const Hp = defineComponent({ name: "ActorNameViteHp", schema: { hp: Types.f32 } });
export const Prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
`;

/** An actor file whose every export is a definition: it accepts its own update. */
const actorFile = (binding: string, name: string, tag: string, head = ""): string => `${head}
import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
export const ${binding} = defineActor("${name}", Prefab, () => ({ tag: ${tag} }));
`;

/** One more export that is no definition: the file does not accept its own update. */
const bossFile = (tag: string): string =>
  actorFile("Boss", "boss", `"${tag}"`, "export const BOSS_HP = 10;");

const FILES: Readonly<Record<string, string>> = {
  "src/core.ts": `export { createEngine } from "@gwenjs/core/node";
export { startScenes } from "@gwenjs/core/bootstrap";
`,
  "src/log.ts": `export const log: unknown[] = [];
`,
  "src/prefab.ts": PREFAB,
  "src/tag.ts": `export const TAG = "old";
`,
  "src/actors/hero.ts": actorFile("Hero", "hero", "TAG", 'import { TAG } from "../tag";'),
  "src/actors/boss.ts": bossFile("old"),
  "src/actors/twin.ts": actorFile("Twin", "hero", '"twin"'),
  "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const Menu = defineScene("Menu", () => {});
`,
  "src/scenes/level.ts": `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Boss } from "../actors/boss";
import { log } from "../log";
export const Level = defineScene("Level", () => {
  const boss = useActor(Boss);
  onEnter(() => {
    try {
      log.push(Boss._instances.get(boss.spawn())?.api?.tag);
    } catch (error) {
      log.push(error instanceof Error && "code" in error ? error.code : error);
    }
  });
});
`,
};

const roots: string[] = [];
const closers: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A project under this package, so `@gwenjs/*` resolves. */
function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(PACKAGE, ".actor-name-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

/** The dev server of a project, a module runner that hears its updates, and a running engine. */
async function game() {
  const root = project(FILES);
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    plugins: [gwenVitePlugin()],
    resolve: { alias: gwenSourceAliases() },
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  closers.push(() => server.close());
  const runner = createServerModuleRunner(server.environments.ssr);
  closers.push(() => runner.close());
  const load = (file: string) => runner.import(`/${file}`);
  const core = await load("src/core.ts");
  const engine = await core.createEngine({ maxEntities: 64 });
  closers.push(() => engine.stop());
  await engine.startExternal();
  return { root, server, load, core, engine };
}

/** Save `file` and wait for the report of the swap the page runs. */
async function save(server: ViteDevServer, root: string, file: string, text: string) {
  const { hot } = server.environments.ssr;
  let heard: (payload: unknown) => void = () => {};
  const report = new Promise<unknown>((resolve) => {
    heard = resolve;
  });
  hot.on("gwen:hmr-report", heard);
  try {
    writeFileSync(path.join(root, file), text);
    server.watcher.emit("change", path.join(root, file));
    return await report;
  } finally {
    hot.off("gwen:hmr-report", heard);
  }
}

/** The code of what `run` rejects with, or `"accepted"`. */
async function codeOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
    return "accepted";
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : error;
  }
}

describe("an actor name under the real Vite plugin", () => {
  it("file save", async () => {
    const { root, server, load, core, engine } = await game();
    const { Hero } = await load("src/actors/hero.ts");
    const { Menu } = await load("src/scenes/menu.ts");
    const { Level } = await load("src/scenes/level.ts");
    const { log } = await load("src/log.ts");
    await core.startScenes(
      engine,
      (registry: { register(scene: unknown): void }) => {
        registry.register(Menu);
        registry.register(Level);
      },
      "Menu",
    );
    const scenes = engine.inject("scenes");
    await engine.use(Hero.plugin);
    const spawn = () => engine.run(() => Hero._instances.get(Hero._plugin.spawn())?.api?.tag);
    const live = engine.run(() => Hero._plugin.spawn());

    // A file that accepts its own update.
    await save(server, root, "src/actors/hero.ts", actorFile("Hero", "hero", '"saved"'));
    expect(engine.run(() => Hero._instances.get(live)?.api?.tag)).toBe("saved");
    expect(spawn()).toBe("saved");

    // One that does not: the scene that imports it accepts, and it is no longer live.
    await scenes.replace("Level");
    await scenes.replace("Menu");
    await save(server, root, "src/actors/boss.ts", bossFile("new"));
    await scenes.replace("Level");
    expect(log).toEqual(["old", "new"]);

    const { Twin } = await load("src/actors/twin.ts");
    expect(await codeOf(engine.use(Twin.plugin))).toBe("CORE:ACTOR_NAME_DUPLICATE");
  }, 120_000);

  it("import save", async () => {
    const { root, server, load, engine } = await game();
    const { Hero } = await load("src/actors/hero.ts");
    await engine.use(Hero.plugin);
    const live = engine.run(() => Hero._plugin.spawn());

    await save(server, root, "src/tag.ts", `export const TAG = "new";\n`);

    expect(engine.run(() => Hero._instances.get(live)?.api?.tag)).toBe("new");
    const saved = (await load("src/actors/hero.ts")).Hero;
    expect(await codeOf(engine.use(saved.plugin))).toBe("accepted");
    expect(engine.run(() => saved._instances.get(saved._plugin.spawn())?.api?.tag)).toBe("new");
    const { Twin } = await load("src/actors/twin.ts");
    expect(await codeOf(engine.use(Twin.plugin))).toBe("CORE:ACTOR_NAME_DUPLICATE");
  }, 120_000);
});

const TWIN_GAME = `import { createEngine } from "@gwenjs/core/node";
import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "./prefab";

export async function twin(options: object) {
  const engine = await createEngine(options);
  try {
    await engine.use(defineActor("hero", Prefab, () => ({})).plugin);
    await engine.use(defineActor("hero", Prefab, () => ({})).plugin);
    return "accepted";
  } catch (error) {
    return error;
  } finally {
    await engine.stop();
  }
}
`;

/** A build of the twin game: its entry and the text of every chunk. */
async function built(mode: "production" | "development") {
  const root = project({ "src/prefab.ts": PREFAB, "src/twin.ts": TWIN_GAME });
  const out = path.join(root, "dist");
  await build({
    configFile: false,
    root,
    mode,
    logLevel: "silent",
    plugins: [gwenVitePlugin()],
    resolve: { alias: gwenSourceAliases() },
    ssr: { noExternal: true },
    build: {
      ssr: "src/twin.ts",
      outDir: out,
      minify: true,
      rollupOptions: { output: { entryFileNames: "twin.mjs" } },
    },
  });
  const chunks = readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.m?js$/.test(file))
    .map((file) => readFileSync(path.join(out, file), "utf8"));
  return { entry: path.join(out, "twin.mjs"), text: chunks.join("\n") };
}

describe("a production build", () => {
  it("prod hint", async () => {
    const production = await built("production");
    const development = await built("development");
    const module = await import(/* @vite-ignore */ pathToFileURL(production.entry).href);

    const refused: unknown = await module.twin({
      jsUrl: pathToFileURL(path.join(WASM, "gwen_core_factory.js")).href,
      wasmBytes: readFileSync(path.join(WASM, "gwen_core_bg.wasm")),
    });

    expect(refused).toMatchObject({ code: "CORE:ACTOR_NAME_DUPLICATE", hint: undefined });
    expect(String(refused)).toContain('"hero"');
    expect(production.text).toContain("CORE:ACTOR_NAME_DUPLICATE");
    expect(production.text).not.toContain("platformer:");
    expect(development.text).toContain("platformer:");
  }, 240_000);
});
