/** @file A scope born late, or moved by a pool, follows the scene it belongs to. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { useHook } from "../../src/index.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    /** A custom event of the late-scope tests. */
    "cover:late": () => void;
  }
}

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverLateHp"), defaults: { value: 1 } }]);

describe("scene cover late scopes", () => {
  it("a spawn from a level listener under a modal is covered", async () => {
    const engine = await boot();
    let updates = 0;
    const Thing = defineActor("CoverLateThing", Prefab, () =>
      useHook("engine:update", () => updates++),
    );
    await engine.use(Thing._plugin);
    const Level = defineScene("Level", () => {
      const things = useActor(Thing);
      useHook("cover:late", () => {
        things.spawn();
      });
    });
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    /** How often the spawned actor updated over `count` frames. */
    const ran = async (count: number): Promise<number> => {
      const from = updates;
      for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
      return updates - from;
    };
    await ran(1);

    await navigatorOf(engine).push("Pause");
    await engine.hooks.callHook("cover:late");
    const underModal = await ran(3);
    await navigatorOf(engine).back();

    expect({ underModal, afterBack: await ran(3) }).toEqual({ underModal: 0, afterBack: 3 });
  });

  it("a pooled actor re-acquired under a modal follows the modal", async () => {
    const engine = await boot();
    let updates = 0;
    const Unit = defineActor("CoverLateUnit", Prefab, () =>
      useHook("engine:update", () => updates++),
    );
    const UnitPool = defineActorPool(Unit, { size: 1 });
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    const Level = defineScene("Level", () => {
      const pool = useActorPool(UnitPool);
      onEnter(() => pool.release(pool.acquire()));
    });
    const Pause = defineScene(
      "Pause",
      () => {
        const pool = useActorPool(UnitPool);
        onEnter(() => void pool.acquire());
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    await engine.advance(1 / 60);

    await navigatorOf(engine).push("Pause");
    const from = updates;
    for (let frame = 0; frame < 3; frame++) await engine.advance(1 / 60);

    expect(updates - from).toBe(3);
  });
});
