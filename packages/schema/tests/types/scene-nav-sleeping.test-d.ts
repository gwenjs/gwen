import { describe, expectTypeOf, it } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";

/** `true` only when `X` and `Y` are the same type, `readonly` modifiers included. */
type Same<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;

describe("scene navigator sleeping", () => {
  it("sleeping is a readonly string array", () => {
    expectTypeOf<GwenSceneNavigator["sleeping"]>().toEqualTypeOf<readonly string[]>();
    // A readonly property: assigning it is an error. A mutable one would not match.
    expectTypeOf<
      Same<Pick<GwenSceneNavigator, "sleeping">, { readonly sleeping: readonly string[] }>
    >().toEqualTypeOf<true>();
  });
});
