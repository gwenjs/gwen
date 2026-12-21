import { expectTypeOf, it } from "vitest";
import type { PhysicsAdapter } from "../../src/index.js";

it("PhysicsAdapter has no onPrefab member", () => {
  expectTypeOf<"onPrefab">().not.toExtend<keyof PhysicsAdapter<"2d", object>>();
});
