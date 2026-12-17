import { describe, expectTypeOf, it } from "vitest";
import type { GwenSceneName, GwenScopeState, HookBusBase, IGwenScope } from "@gwenjs/schema";

describe("scope state types", () => {
  it("scope exposes state, onStateChange, owner, scene and realTime", () => {
    expectTypeOf<IGwenScope["state"]>().toEqualTypeOf<GwenScopeState>();
    expectTypeOf<GwenScopeState>().toEqualTypeOf<"active" | "covered" | "asleep" | "dormant">();
    expectTypeOf<IGwenScope["owner"]>().toEqualTypeOf<IGwenScope | null>();
    expectTypeOf<IGwenScope["scene"]>().toEqualTypeOf<GwenSceneName | null>();
    expectTypeOf<IGwenScope["realTime"]>().toEqualTypeOf<boolean>();
    expectTypeOf<IGwenScope["onStateChange"]>().toEqualTypeOf<
      (fn: (state: GwenScopeState, previous: GwenScopeState) => void) => () => void
    >();
  });

  it("hook on the bus returns a function", () => {
    expectTypeOf<ReturnType<HookBusBase["hook"]>>().toEqualTypeOf<() => void>();
  });
});
