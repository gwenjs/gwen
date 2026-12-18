/**
 * @file A pooled actor of a covered scene is covered too, also when it was released and acquired
 * again. A pool release is queued: the slot is dormant from the flush of that frame, and the next
 * frame's acquire reuses it. Real engines, public scene and pool APIs.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index.js";
import type { ActorPool } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

const Prefab = definePrefab([{ def: stubValue("CoverPoolHp"), defaults: { value: 1 } }]);

describe("scene cover pool", () => {
  it("a pooled actor of the level is covered, also when re-acquired", async () => {
    const engine = await boot();
    const counts = { updates: 0 };
    const Unit = defineActor("CoverPoolUnit", Prefab, () => {
      useHook("engine:update", () => {
        counts.updates++;
      });
    });
    const UnitPool = defineActorPool(Unit, { size: 2 });
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    let step: "idle" | "release" | "acquire" = "idle";
    let pool: ActorPool<void, unknown> | null = null;
    let first: EntityId | null = null;
    let again: EntityId | null = null;
    const Driver = defineSystem("CoverPoolDriver", () => {
      onUpdate(() => {
        if (pool === null || first === null) return;
        if (step === "release") pool.release(first);
        if (step === "acquire") again = pool.acquire();
        step = "idle";
      });
    });
    const Level = defineScene("Level", () => {
      pool = useActorPool(UnitPool);
      first = pool.acquire();
      useSystem(Driver());
    });
    await startScenes(
      engine,
      manifestOf(
        Level,
        defineScene("Pause", () => {}, { overlay: "modal" }),
        defineScene("Pause2", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await frames(engine, 1);

    const base = counts.updates;
    await navigator.push("Pause");
    await frames(engine, 3);
    const underFirst = counts.updates - base;
    await navigator.back();
    step = "release";
    await frames(engine, 1);
    step = "acquire";
    await frames(engine, 1);
    const reacquired = counts.updates;
    await navigator.push("Pause2");
    await frames(engine, 3);
    const underSecond = counts.updates - reacquired;
    await navigator.back();
    await frames(engine, 3);

    expect({
      underFirst,
      reusedSlot: again === first,
      underSecond,
      afterBack: counts.updates - reacquired,
    }).toEqual({ underFirst: 0, reusedSlot: true, underSecond: 0, afterBack: 3 });
  });
});
