/**
 * @file The game of the page "Writing a kit" plays: its real `gwen.config.ts`, the built kit, the
 * real `gwen()` plugin and the real physics2d WASM. The renderer is a stand-in that records what it
 * is asked to draw. Needs `pnpm build:ts`.
 */
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { gwen } from "@gwenjs/vite";
import { createServer, createServerModuleRunner } from "vite";
import { afterEach, describe, expect, it } from "vitest";

import { builtKit, hasFixture, linkedGame, removeFolders, write } from "../first-kit-setup.ts";

/** What the test drives, loaded as the game loads it: one copy of each package. */
const RUN = `export { useActor } from "@gwenjs/core/actor";
export { startScenes } from "@gwenjs/core/bootstrap";
export { createRealEngine } from "@gwenjs/core/testing";
export { drawn } from "#gwen/visual";
export { Coin } from "coins-kit/coin";
export { level } from "./scenes/level";
`;

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  removeFolders();
});

describe("the game of the first kit", { timeout: 240_000 }, () => {
  it("the hero takes a coin and the kit counts it", async () => {
    expect(hasFixture("game/src/scenes/level.ts"), "the scene of the fixture").toBe(true);
    const root = linkedGame(builtKit(), true);
    write(root, "src/run.ts", RUN);
    const app = new GwenApp();
    await app.setupModules(await resolveGwenConfig(root), { root });
    const server = await createServer({
      configFile: false,
      root,
      logLevel: "silent",
      appType: "custom",
      plugins: gwen({ root }),
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, ws: false, watch: null },
    });
    closers.push(() => server.close());
    const runner = createServerModuleRunner(server.environments.ssr);
    closers.push(() => runner.close());
    const run = await runner.import("/src/run.ts");
    const handle = await run.createRealEngine({ variant: "physics2d", maxEntities: 64 });
    try {
      const { engine } = handle;
      // The plugins the build declares for the game, installed in its order.
      for (const declared of app.pluginDeclarations) {
        if (declared.src !== "@gwenjs/physics2d" && declared.src !== "coins-kit") continue;
        const loaded = await runner.import(declared.src);
        await engine.use(loaded[declared.export ?? "default"](declared.options));
      }
      await handle.advance(0, 1 / 60);
      await run.startScenes(
        engine,
        (registry: { register(scene: unknown): void }) => registry.register(run.level),
        "level",
      );
      const state = () => ({
        coins: engine.run(() => run.useActor(run.Coin).count()),
        taken: engine.inject("coins:purse").count,
      });
      expect(state()).toEqual({ coins: 2, taken: 0 });
      expect(run.drawn.map((look: { color: string }) => look.color).sort()).toEqual([
        "#e53935",
        "#fdd835",
        "#fdd835",
      ]);

      await handle.advance(90, 1 / 60);

      // The coin on the way of the hero is gone and counted. The other one stays.
      expect(state()).toEqual({ coins: 1, taken: 1 });
    } finally {
      await handle.dispose();
    }
  });
});
