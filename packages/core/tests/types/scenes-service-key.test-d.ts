import { describe, expectTypeOf, it } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import type { GwenSceneNavigator } from "@gwenjs/schema";

declare const engine: GwenEngine;

describe("scenes service key", () => {
  it("tryInject scenes is a navigator or undefined", () => {
    expectTypeOf(engine.tryInject("scenes")).toEqualTypeOf<GwenSceneNavigator | undefined>();
    expectTypeOf(engine.inject("scenes")).toEqualTypeOf<GwenSceneNavigator>();
  });
});
