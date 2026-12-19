/**
 * @file Leaving a scene despawns the actors of the handle its factory kept, and no other.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import type { ActorHandle } from "@gwenjs/core/actor";
import type { SceneFactory } from "@gwenjs/core/scene";
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { startScenes } from "../../src/bootstrap.js";
import { stubValue } from "../helpers/stub-component";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const Hp = stubValue("SceneActorOwnershipHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

/** A manifest that registers each given scene. */
function manifestOf(
  ...scenes: SceneFactory[]
): (registry: { register(s: SceneFactory): void }) => void {
  return (registry) => {
    for (const scene of scenes) registry.register(scene);
  };
}

/** Replace the current scene of `engine` with `name`, through the public navigator. */
async function replaceWith(engine: Engine, name: string): Promise<void> {
  await engine.run(async () => {
    await useScenes().replace(name);
  });
}

describe("scene actor ownership", () => {
  it("leaving a scene despawns only its handle's actors", async () => {
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    const Thing = defineActor(Prefab, () => {});
    await engine.use(Thing._plugin);

    const kept: ActorHandle<void, void>[] = [];
    let factoryRuns = 0;
    const Home = defineScene("scene-actor-ownership-home", () => {
      factoryRuns += 1;
      kept.push(useActor(Thing));
    });
    const Away = defineScene("scene-actor-ownership-away", () => {});
    const other = engine.run(() => useActor(Thing));
    await startScenes(engine, manifestOf(Home, Away), Home.sceneName);
    const sceneHandle = kept[0];
    if (sceneHandle === undefined) throw new Error("the scene factory kept no handle");
    other.spawn();
    sceneHandle.spawn();
    sceneHandle.spawn();
    const before = other.count();

    await replaceWith(engine, Away.sceneName);
    const afterFirstLeave = other.count();
    // Home is a fresh instance after BACK: its factory kept a new handle.
    await replaceWith(engine, Home.sceneName);
    const freshHandle = kept[1];
    if (freshHandle === undefined) throw new Error("the second scene factory kept no handle");
    freshHandle.spawn();
    freshHandle.spawn();
    await replaceWith(engine, Away.sceneName);

    expect([before, afterFirstLeave, other.count(), factoryRuns]).toEqual([3, 1, 1, 2]);
  });

  it.runIf(__GWEN_DEV__)(
    "an actor despawned by another path is not reported as left alive on scene exit",
    async () => {
      const entries: GwenLogEntry[] = [];
      const engine = await createEngine({
        maxEntities: 64,
        debug: true,
        logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
      });
      engines.push(engine);
      const Thing = defineActor(Prefab, () => {});
      await engine.use(Thing._plugin);
      const kept: ActorHandle<void, void>[] = [];
      const Home = defineScene("scene-actor-ownership-pruned-home", () => {
        kept.push(useActor(Thing));
      });
      const Away = defineScene("scene-actor-ownership-pruned-away", () => {});
      const other = engine.run(() => useActor(Thing));
      await startScenes(engine, manifestOf(Home, Away), Home.sceneName);
      const sceneHandle = kept[0];
      if (sceneHandle === undefined) throw new Error("the scene factory kept no handle");
      other.spawn();
      const ids = [sceneHandle.spawn(), sceneHandle.spawn(), sceneHandle.spawn()];
      // Another path than the handle: the documented `_plugin.despawn`.
      engine.run(() => {
        for (const id of ids) Thing._plugin.despawn(id);
      });

      await replaceWith(engine, Away.sceneName);

      // No false warning for ids gone by another path, and the other handle's actor stays.
      expect([
        entries.filter((entry) => entry.message.includes("[auto-cleanup]")),
        other.count(),
      ]).toEqual([[], 1]);
    },
  );
});
