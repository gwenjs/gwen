/** @file A modal scene runs on the real clock unless `clock: "sim"`. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import { useHook } from "../../src/index.js";
import { defineSystem, useTimer } from "../../src/system/index.js";
import { TweenPlugin } from "../../src/tween/engine-plugin";
import { useTween } from "../../src/tween/runtime/use-tween";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverClockHp"), defaults: { value: 1 } }]);

/** The `realTime` flag of the scope current now. */
function realTimeNow(): boolean | null {
  return getCurrentScope()?.realTime ?? null;
}

describe("scene cover clock", () => {
  it("a modal scene runs on the real clock, clock sim does not", async () => {
    const open = async (clock: "sim" | undefined) => {
      const engine = await boot();
      const read: Record<"scene" | "system" | "actor" | "level", boolean | null> = {
        scene: null,
        system: null,
        actor: null,
        level: null,
      };
      let fired = 0;
      const Thing = defineActor("CoverClockThing", Prefab, () => {
        read.actor = realTimeNow();
      });
      await engine.use(Thing._plugin);
      const LevelSystem = defineSystem("CoverClockLevel", () => {
        read.level = realTimeNow();
      });
      const PauseSystem = defineSystem("CoverClockPause", () => {
        read.system = realTimeNow();
        useTimer(0.1, () => fired++);
      });
      const Level = defineScene("Level", () => {
        useSystem(LevelSystem());
      });
      const Pause = defineScene(
        "Pause",
        () => {
          read.scene = realTimeNow();
          useSystem(PauseSystem());
          useActor(Thing).spawn();
        },
        clock === undefined ? { overlay: "modal" } : { overlay: "modal", clock },
      );
      await startScenes(engine, manifestOf(Level, Pause), "Level");
      await navigatorOf(engine).push("Pause");
      for (let frame = 0; frame < 30; frame++) await engine.advance(1 / 60);
      return { ...read, fired };
    };

    expect({ real: await open(undefined), sim: await open("sim") }).toEqual({
      real: { scene: true, system: true, actor: true, level: false, fired: 1 },
      sim: { scene: false, system: false, actor: false, level: false, fired: 0 },
    });
  });

  it("a modal tween advances while the game tween is frozen", async () => {
    const engine = await boot();
    await engine.use(TweenPlugin());
    const tweens: Record<"level" | "pause", { readonly value: number } | null> = {
      level: null,
      pause: null,
    };
    const slide = () => {
      const tween = useTween<number>({ duration: 1, easing: "linear" });
      if (tween === null) throw new Error("the tween pool dropped the claim");
      tween.play({ from: 0, to: 100 });
      return tween;
    };
    const LevelSystem = defineSystem("CoverClockTweenLevel", () => {
      tweens.level = slide();
    });
    const PauseSystem = defineSystem("CoverClockTweenPause", () => {
      tweens.pause = slide();
    });
    const Level = defineScene("Level", () => {
      useSystem(LevelSystem());
    });
    const Pause = defineScene(
      "Pause",
      () => {
        useSystem(PauseSystem());
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    await navigatorOf(engine).push("Pause");
    for (let frame = 0; frame < 30; frame++) await engine.advance(1 / 60);

    expect({
      level: tweens.level?.value,
      pauseMoved: (tweens.pause?.value ?? 0) > 0,
    }).toEqual({ level: 0, pauseMoved: true });
  });

  it("a pooled actor re-acquired under a modal gets the real step, not the held one", async () => {
    const engine = await boot();
    const steps: number[] = [];
    const Unit = defineActor("CoverClockUnit", Prefab, () =>
      useHook("engine:update", (dt) => steps.push(dt)),
    );
    const UnitPool = defineActorPool(Unit, { size: 1 });
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    const Level = defineScene("Level", () => {
      const pool = useActorPool(UnitPool);
      pool.release(pool.acquire());
    });
    const Pause = defineScene(
      "Pause",
      () => {
        useActorPool(UnitPool).acquire();
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    await engine.advance(1 / 60);

    await navigatorOf(engine).push("Pause");
    const from = steps.length;
    for (let frame = 0; frame < 3; frame++) await engine.advance(1 / 60);
    const underModal = steps.slice(from);

    expect({ frames: underModal.length, moving: underModal.filter((dt) => dt > 0).length }).toEqual(
      {
        frames: 3,
        moving: 3,
      },
    );
  });
});
