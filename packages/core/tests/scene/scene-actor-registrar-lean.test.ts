/** @file `useActor` in the main scene of a `sceneNavigation` off start. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

describe("scene actor registrar lean", () => {
  it("the lean main scene installs the useActor actor before onEnter", async () => {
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
      { def: stub.stubValue("SceneActorRegistrarLeanHp"), defaults: { value: 1 } },
    ]);
    const Player = actor.defineActor("RegistrarLeanPlayer", Prefab, () => {});
    let registered = 0;
    engine.hooks.hook("plugin:registered", (name) => {
      if (name === "RegistrarLeanPlayer") registered++;
    });
    const handles: { count(): number }[] = [];
    const Main = sceneEntry.defineScene("RegistrarLeanMain", () => {
      const player = actor.useActor(Player);
      handles.push(player);
      sceneEntry.onEnter(() => {
        player.spawnOnce();
      });
    });

    const started = await bootstrap
      .startScenes(engine, (registry) => registry.register(Main), "RegistrarLeanMain")
      .then(
        () => "started",
        (error: unknown) => error,
      );

    expect(started).toBe("started");
    expect({ alive: handles[0]?.count(), registered }).toEqual({ alive: 1, registered: 1 });
  });
});
