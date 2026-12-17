import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenEngineTime,
  GwenHoldReason,
  GwenPluginEngine,
  GwenRuntimeHooks,
} from "@gwenjs/schema";

declare const engine: GwenPluginEngine;

describe("engine time contract", () => {
  it("engine.time is typed from schema", () => {
    try {
      expectTypeOf(engine.time).toEqualTypeOf<GwenEngineTime>();
      expectTypeOf(engine.time.holdSimulation("cutscene")).toEqualTypeOf<() => void>();
      expectTypeOf(engine.time.holdSimulation()).toEqualTypeOf<() => void>();
      expectTypeOf(engine.time.simulationHoldReasons).toEqualTypeOf<readonly GwenHoldReason[]>();
      expectTypeOf(engine.time.simulationPaused).toEqualTypeOf<boolean>();
      expectTypeOf(engine.time.realDeltaTime).toEqualTypeOf<number>();
      expectTypeOf(engine.time.timeScale).toEqualTypeOf<number>();
      expectTypeOf<Parameters<GwenEngineTime["holdSimulation"]>>().toEqualTypeOf<
        [reason?: GwenHoldReason | undefined]
      >();
      expectTypeOf<number>().not.toExtend<GwenHoldReason>();
    } catch {
      // type assertions are checked by the compiler, not at run time
    }
  });

  it("the engine hooks are typed", () => {
    expectTypeOf<GwenRuntimeHooks["engine:timescale"]>().toEqualTypeOf<
      (scale: number, previous: number) => void
    >();
    expectTypeOf<GwenRuntimeHooks["engine:pause"]>().toEqualTypeOf<
      (reasons: readonly GwenHoldReason[]) => void
    >();
    expectTypeOf<GwenRuntimeHooks["engine:resume"]>().toEqualTypeOf<
      (reasons: readonly GwenHoldReason[]) => void
    >();
    try {
      engine.hooks.hook("engine:timescale", (scale, previous) => {
        expectTypeOf(scale).toEqualTypeOf<number>();
        expectTypeOf(previous).toEqualTypeOf<number>();
      });
    } catch {
      // type assertions are checked by the compiler, not at run time
    }
  });
});
