/** @file A pooled actor of a covered scene is covered, also when re-acquired. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { useHook } from "../../src/index.js";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index.js";
import type { ActorPool } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverPoolHp"), defaults: { value: 1 } }]);

describe("scene cover pool", () => {
  it("a pooled actor of the level is covered, also when re-acquired", async () => {
    const engine = await boot();
    let updates = 0;
    const Unit = defineActor("CoverPoolUnit", Prefab, () =>
      useHook("engine:update", () => updates++),
    );
    const UnitPool = defineActorPool(Unit, { size: 2 });
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    let step: "idle" | "release" | "acquire" = "idle";
    const slots: EntityId[] = [];
    let pool: ActorPool<void, unknown> | null = null;
    const Driver = defineSystem("CoverPoolDriver", () => {
      onUpdate(() => {
        const first = slots[0];
        if (pool !== null && first !== undefined && step === "release") pool.release(first);
        if (pool !== null && step === "acquire") slots.push(pool.acquire());
        step = "idle";
      });
    });
    const Level = defineScene("Level", () => {
      const handle = useActorPool(UnitPool);
      pool = handle;
      onEnter(() => void slots.push(handle.acquire()));
      useSystem(Driver());
    });
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    const navigator = navigatorOf(engine);
    /** How often the pooled actor updated over `count` frames. */
    const ran = async (count: number): Promise<number> => {
      const from = updates;
      for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
      return updates - from;
    };
    await ran(1);

    await navigator.push("Pause");
    const underFirst = await ran(3);
    await navigator.back();
    step = "release";
    await ran(1);
    step = "acquire";
    await ran(1);
    await navigator.push("Pause");
    const underSecond = await ran(3);
    await navigator.back();

    expect({
      underFirst,
      reusedSlot: slots[1] === slots[0],
      underSecond,
      afterBack: await ran(3),
    }).toEqual({ underFirst: 0, reusedSlot: true, underSecond: 0, afterBack: 3 });
  });
});
