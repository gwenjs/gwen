/**
 * @file A saved actor takes over its held name through the real Vite plugin: a dev server (module
 * runner with HMR, `virtual:gwen/hmr`, nothing flagged by hand) and a scene that was left.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gwenVitePlugin } from "@gwenjs/vite";
import { createServer, createServerModuleRunner } from "vite";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** An actor file with an export that is no definition: it does not accept its own update. */
const heroFile = (tag: string): string => `import { defineActor } from "@gwenjs/core/actor";
import { Prefab } from "../prefab";
import { TAG } from "../tag";
export const HERO_HP = 10;
export const Hero = defineActor("hero", Prefab, () => ({ tag: ${tag} }));
`;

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
  "src/scenes/level.ts": `import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useActor } from "@gwenjs/core/actor";
import { Hero } from "../actors/hero";
import { log } from "../log";
export const Level = defineScene("Level", () => {
  const hero = useActor(Hero);
  onEnter(() => {
    try {
      log.push(Hero._instances.get(hero.spawn())?.api?.tag);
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
function project(): string {
  const root = mkdtempSync(path.join(PACKAGE, ".actor-name-"));
  roots.push(root);
  for (const [file, text] of Object.entries(FILES)) {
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

/** Visit `Level`, leave it, save `file`, visit it again: the code each visit spawned. */
async function savedWhileLeft(file: string, text: string): Promise<unknown> {
  const root = project();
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
  await scenes.replace("Level");
  await scenes.replace("Menu");

  await save(server, root, file, text);
  await scenes.replace("Level");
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
});
