import { describe, expectTypeOf, it } from "vitest";
import type { GwenPhysics3DOptimizerOptions } from "../../src/module";

type Physics3DOptimizerMode = NonNullable<GwenPhysics3DOptimizerOptions["mode"]>;

const transformIsNotAPhysics3DOptimizerMode: "transform" extends Physics3DOptimizerMode
  ? never
  : true = true;

const warnIsAPhysics3DOptimizerMode: "warn" extends Physics3DOptimizerMode ? true : never = true;

const omittedPhysics3DOptimizerOptions: GwenPhysics3DOptimizerOptions = {};

describe("GwenPhysics3DOptimizerOptions", () => {
  it("options mode accepts warn and refuses transform", () => {
    expectTypeOf<Physics3DOptimizerMode>().toEqualTypeOf<"warn">();
    expectTypeOf(transformIsNotAPhysics3DOptimizerMode).toEqualTypeOf<true>();
    expectTypeOf(warnIsAPhysics3DOptimizerMode).toEqualTypeOf<true>();
    expectTypeOf(omittedPhysics3DOptimizerOptions).toEqualTypeOf<GwenPhysics3DOptimizerOptions>();
  });
});
