/**
 * @file Saved files and actor names through the real Vite plugin: a dev server (module runner with
 * HMR, `virtual:gwen/hmr`, nothing flagged by hand) and a scene that was left, then a production
 * build.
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

/** An actor file with an export that is no definition: it does not accept its own update. */
const heroFile = (tag: string): string => `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
import { TAG } from "../tag";
export const HERO_HP = 10;
export const Hero = defineActor("hero", Prefab, () => ({ tag: ${tag} }));
`;

/** A scene file that spawns one `binding` of `actors/<file>` on enter, or nothing with null. */
const levelFile = (binding: string | null, file = "hero"): string => {
  const spawn = `const actor = useActor(${binding});
  onEnter(() => {
    try {
      log.push(${binding}._instances.get(actor.spawn())?.api?.tag);
    } catch (error) {
      log.push(error instanceof Error && "code" in error ? error.code : error);
    }
  });`;
  return `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
${binding === null ? "" : `import { ${binding} } from "../actors/${file}";`}
import { log } from "../log";
export const Level = defineScene("Level", () => {
  ${binding === null ? 'onEnter(() => void log.push("empty"));' : spawn}
});
`;
};

const FILES: Readonly<Record<string, string>> = {
  "src/core.ts": `export { createEngine } from "@gwenjs/core/node";
export { startScenes } from "@gwenjs/core/bootstrap";
`,
  "src/log.ts": `export const log: unknown[] = [];
`,
  "src/prefab.ts": `import { definePrefab } from "@gwenjs/core/actor";
import { defineComponent, Types } from "@gwenjs/core";
const Hp = defineComponent({ name: "ActorNameViteHp", schema: { hp: Types.f32 } });
export const Prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);
`,
  "src/tag.ts": `export const TAG = "old";
`,
  "src/actors/hero.ts": heroFile("TAG"),
  "src/scenes/menu.ts": `import { defineScene } from "@gwenjs/core/scene";
export const Menu = defineScene("Menu", () => {});
`,
  "src/scenes/level.ts": levelFile("Hero"),
  // Another definition under the name of the hero.
  "src/actors/other.ts": `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
export const Other = defineActor("hero", Prefab, () => ({ tag: "other" }));
`,
  // Another actor, in a file nothing saves: it records what happens to it.
  "src/actors/pet.ts": `import { defineActor, onDestroy, onStart } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { Prefab } from "../prefab";
export const events: string[] = [];
export const Pet = defineActor("pet", Prefab, () => {
  const state = { ticks: 0 };
  onStart(() => void events.push("start"));
  onDestroy(() => void events.push("destroy"));
  onUpdate(() => void (state.ticks += 1));
  return state;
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
function project(files: Readonly<Record<string, string>> = FILES): string {
  const root = mkdtempSync(path.join(PACKAGE, ".actor-name-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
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

/** A running project on `Menu`. `visit` enters `Level` then leaves it, `save` saves one file. */
async function game(files?: Readonly<Record<string, string>>) {
  const root = project(files);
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
  const load = (module: string) => runner.import(`/${module}`);
  const core = await load("src/core.ts");
  const engine = await core.createEngine({ maxEntities: 64 });
  closers.push(() => engine.stop());
  await engine.startExternal();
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
  const visit = async (): Promise<void> => {
    await scenes.replace("Level");
    await scenes.replace("Menu");
  };
  const saveFile = (file: string, text: string) => save(server, root, file, text);
  return { engine, load, log, visit, save: saveFile };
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

/** Visit `Level`, leave it, save `file`, visit it again: the code each visit spawned. */
async function savedWhileLeft(file: string, text: string): Promise<unknown> {
  const { log, visit, save } = await game();
  await visit();
  await save(file, text);
  await visit();
  return log;
}

describe("a saved actor under the real Vite plugin", () => {
  it("file save", async () => {
    const log = await savedWhileLeft("src/actors/hero.ts", heroFile('"new"'));

    expect(log).toEqual(["old", "new"]);
  }, 120_000);

  it("import save", async () => {
    const log = await savedWhileLeft("src/tag.ts", `export const TAG = "new";\n`);

    expect(log).toEqual(["old", "new"]);
  }, 120_000);

  it("file save spares another actor", async () => {
    const { engine, load, log, visit, save } = await game();
    const { Pet, events } = await load("src/actors/pet.ts");
    await engine.use(Pet.plugin);
    const id = engine.run(() => Pet._plugin.spawn());
    const pet = engine.run(() => Pet._instances.get(id));
    await visit();
    await engine.advance(0.1);
    const ticks = pet.api.ticks;

    await save("src/actors/hero.ts", heroFile('"new"'));
    await visit();
    await engine.advance(0.1);

    expect(log).toEqual(["old", "new"]);
    // The same instance on the same entity, neither destroyed nor started again, still updated.
    expect(engine.run(() => Pet._instances.get(id))).toBe(pet);
    expect(events).toEqual(["start"]);
    expect(pet.api.ticks).toBeGreaterThan(ticks);
  }, 120_000);

  it("renamed actor", async () => {
    const { engine, log, visit, save } = await game();
    await visit();

    await save("src/actors/hero.ts", heroFile('"new"').replace('"hero"', '"knight"'));
    await visit();
    expect(engine.getStats().plugins).toContain("knight");
    // Nothing asks for `hero` any more: a later save of the scene can use another actor of it.
    await save("src/scenes/level.ts", levelFile("Other", "other"));
    await visit();

    expect(log).toEqual(["old", "new", "other"]);
  }, 120_000);

  it("twin save", async () => {
    // Every export is a definition: the file accepts its own update.
    const hero = (tag: string): string => heroFile(tag).replace("export const HERO_HP = 10;\n", "");
    const { engine, load, log, visit, save } = await game({
      ...FILES,
      "src/actors/hero.ts": hero("TAG"),
    });
    const { Hero } = await load("src/actors/hero.ts");
    const { Other } = await load("src/actors/other.ts");
    await engine.use(Hero.plugin);
    engine.run(() => Hero._plugin.spawn());

    expect(await codeOf(engine.use(Other.plugin))).toBe("CORE:ACTOR_NAME_DUPLICATE");
    const report = await save("src/actors/hero.ts", hero('"new"'));
    await visit();

    expect(report).toEqual({
      applied: { status: "applied", kind: "actor", name: "hero", count: 1 },
    });
    expect(log).toEqual(["new"]);
  }, 120_000);

  it("removed actor", async () => {
    const { log, visit, save } = await game();
    await visit();

    await save("src/scenes/level.ts", levelFile(null));
    await visit();
    // Nothing that was saved since asks for `hero`: another actor of the name takes it.
    await save("src/scenes/level.ts", levelFile("Other", "other"));
    await visit();

    expect(log).toEqual(["old", "empty", "other"]);
  }, 120_000);
});

const TWIN_GAME = `import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { defineComponent, Types } from "@gwenjs/core";
const Hp = defineComponent({ name: "ActorNameProdHp", schema: { hp: Types.f32 } });
const Prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);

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
  const root = project({ "src/twin.ts": TWIN_GAME });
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

describe("a second actor in a production build", () => {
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
