/**
 * @file Leaving a scene despawns the actors of the handle its factory kept, and no other.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import type { ActorHandle } from "@gwenjs/core/actor";
import { defineScene, defineSceneRouter, useSceneRouter } from "@gwenjs/core/scene";
import { stubValue } from "../helpers/stub-component";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const Hp = stubValue("SceneActorOwnershipHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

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
    const Router = defineSceneRouter({
      initial: "home",
      routes: {
        home: { scene: Home, on: { GO: "away" } },
        away: { scene: Away, on: { BACK: "home" } },
      },
    });
    const other = engine.run(() => useActor(Thing));
    const nav = engine.run(() => useSceneRouter(Router));
    const sceneHandle = kept[0];
    if (sceneHandle === undefined) throw new Error("the scene factory kept no handle");
    other.spawn();
    sceneHandle.spawn();
    sceneHandle.spawn();
    const before = other.count();

    await nav.send("GO");
    const afterFirstLeave = other.count();
    await nav.send("BACK");
    sceneHandle.spawn();
    sceneHandle.spawn();
    await nav.send("GO");

    expect([before, afterFirstLeave, other.count(), factoryRuns]).toEqual([3, 1, 1, 1]);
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
      const Router = defineSceneRouter({
        initial: "home",
        routes: {
          home: { scene: Home, on: { GO: "away" } },
          away: { scene: Away, on: {} },
        },
      });
      const other = engine.run(() => useActor(Thing));
      const nav = engine.run(() => useSceneRouter(Router));
      const sceneHandle = kept[0];
      if (sceneHandle === undefined) throw new Error("the scene factory kept no handle");
      other.spawn();
      const ids = [sceneHandle.spawn(), sceneHandle.spawn(), sceneHandle.spawn()];
      // Another path than the handle: the documented `_plugin.despawn`.
      engine.run(() => {
        for (const id of ids) Thing._plugin.despawn(id);
      });

      await nav.send("GO");

      // No false warning for ids gone by another path, and the other handle's actor stays.
      expect([
        entries.filter((entry) => entry.message.includes("[auto-cleanup]")),
        other.count(),
      ]).toEqual([[], 1]);
    },
  );
});
