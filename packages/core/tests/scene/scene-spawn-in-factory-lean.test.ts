/** @file A factory spawn in a `sceneNavigation` off start rejects. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

describe("scene spawn in factory lean", () => {
  it("flag off, a factory spawn rejects with SCENE_SPAWN_IN_FACTORY naming the scene", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const bootstrap = await import("../../src/bootstrap.js");
    const node = await import("../../src/node.js");
    const sceneEntry = await import("../../src/scene-entry.js");
    const actor = await import("../../src/actor/index.js");
    const stub = await import("../helpers/stub-component");
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const Prefab = actor.definePrefab([
      { def: stub.stubValue("SpawnInFactoryLeanHp"), defaults: { value: 1 } },
    ]);
    const Player = actor.defineActor("SpawnInFactoryLeanPlayer", Prefab, () => {});
    const Main = sceneEntry.defineScene("SpawnInFactoryLeanMain", () => {
      actor.useActor(Player).spawn();
    });

    const refused = await bootstrap
      .startScenes(engine, (registry) => registry.register(Main), "SpawnInFactoryLeanMain")
      .then(
        () => ({ code: null, namesScene: false, namesOnEnter: false }),
        (error: unknown) => {
          const code = error instanceof Error && "code" in error ? error.code : null;
          const message = error instanceof Error ? error.message : "";
          return {
            code,
            namesScene: message.includes("SpawnInFactoryLeanMain"),
            namesOnEnter: message.includes("onEnter"),
          };
        },
      );

    expect(refused).toEqual({
      code: "CORE:SCENE_SPAWN_IN_FACTORY",
      namesScene: true,
      namesOnEnter: true,
    });
  });
});
