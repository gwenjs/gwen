/** @file A pooled actor born under a modal follows the clock of the scene that acquires it. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index.js";
import { useHook } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverClockMoveHp"), defaults: { value: 1 } }]);

const rounded = (steps: readonly number[]) => steps.map((dt) => Number(dt.toFixed(6)));

/** A pool made by `Level`; the actor is first acquired by `Pause` (modal), so it is born there. */
async function bornUnderModal() {
  const engine = await boot();
  const seen: { steps: number[]; depths: number[] } = { steps: [], depths: [] };
  const Unit = defineActor("CoverClockMoveUnit", Prefab, () =>
    useHook("engine:update", (dt) => {
      seen.steps.push(dt);
      seen.depths.push(new Error().stack?.split("\n").length ?? 0);
    }),
  );
  const UnitPool = defineActorPool(Unit, { size: 1 });
  await engine.use(Unit._plugin);
  await engine.use(UnitPool.plugin);
  const hand: { acquire: () => void; release: () => void } = {
    acquire: () => {},
    release: () => {},
  };
  let acquireInLevel = false;
  const Level = defineScene("Level", () => {
    const pool = useActorPool(UnitPool);
    let held: ReturnType<typeof pool.acquire> | null = null;
    hand.acquire = () => {
      held = pool.acquire();
    };
    hand.release = () => {
      if (held !== null) pool.release(held);
      held = null;
    };
    useHook("engine:update", () => {
      if (!acquireInLevel) return;
      acquireInLevel = false;
      hand.acquire();
    });
  });
  const Pause = defineScene(
    "Pause",
    () => {
      onEnter(() => hand.acquire());
    },
    { overlay: "modal" },
  );
  await startScenes(engine, manifestOf(Level, Pause), "Level");
  await engine.advance(1 / 60);
  return {
    engine,
    seen,
    release: async () => {
      hand.release();
      await engine.advance(1 / 60);
    },
    acquireInLevel: () => {
      acquireInLevel = true;
    },
  };
}

describe("scene cover clock move", () => {
  it("a pooled actor born under a modal gets the simulation step once the level acquires it", async () => {
    const { engine, seen, release, acquireInLevel } = await bornUnderModal();
    engine.timeScale = 0.5;
    await navigatorOf(engine).push("Pause");
    await release();
    await navigatorOf(engine).back();
    acquireInLevel();
    await engine.advance(1 / 60);
    seen.steps.length = 0;
    for (let frame = 0; frame < 3; frame++) await engine.advance(1 / 60);
    const underLevel = rounded(seen.steps);
    await release();
    await navigatorOf(engine).push("Pause");
    seen.steps.length = 0;
    await engine.advance(1 / 60);
    await navigatorOf(engine).back();

    expect({ underLevel, underModal: rounded(seen.steps) }).toEqual({
      underLevel: rounded([1 / 120, 1 / 120, 1 / 120]),
      underModal: rounded([1 / 60]),
    });
  });

  it("a pooled actor born under a modal keeps one call depth and the right step over three cycles", async () => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = Number.POSITIVE_INFINITY;
    try {
      const { engine, seen, release, acquireInLevel } = await bornUnderModal();
      engine.timeScale = 0.5;
      const modal: { step: number; depth: number }[] = [];
      const level: { step: number; depth: number }[] = [];
      const lastFrame = async (into: { step: number; depth: number }[]) => {
        seen.steps.length = 0;
        seen.depths.length = 0;
        await engine.advance(1 / 60);
        into.push({
          step: Number((seen.steps.at(-1) ?? 0).toFixed(6)),
          depth: seen.depths.at(-1) ?? 0,
        });
      };
      for (let cycle = 0; cycle < 3; cycle++) {
        await navigatorOf(engine).push("Pause");
        await lastFrame(modal);
        await release();
        await navigatorOf(engine).back();
        acquireInLevel();
        await engine.advance(1 / 60);
        await lastFrame(level);
        await release();
      }

      expect({
        modalSteps: modal.map((read) => read.step),
        levelSteps: level.map((read) => read.step),
        modalDepths: modal.map((read) => read.depth === modal[0]?.depth),
        levelDepths: level.map((read) => read.depth === level[0]?.depth),
      }).toEqual({
        modalSteps: rounded([1 / 60, 1 / 60, 1 / 60]),
        levelSteps: rounded([1 / 120, 1 / 120, 1 / 120]),
        modalDepths: [true, true, true],
        levelDepths: [true, true, true],
      });
    } finally {
      Error.stackTraceLimit = limit;
    }
  });
});
