import { describe, expectTypeOf, it } from "vitest";
import type { GwenScopeType } from "@gwenjs/schema";

// A refusal is asserted on the type: `not.toExtend` is false when the value would compile.
describe("scope types", () => {
  it("zone is a scope type and zones is not", () => {
    expectTypeOf<"zone">().toExtend<GwenScopeType>();
    expectTypeOf<"zones">().not.toExtend<GwenScopeType>();
    expectTypeOf<"engine" | "plugin" | "scene" | "actor" | "system">().toExtend<GwenScopeType>();
  });
});
