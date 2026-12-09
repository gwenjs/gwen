import { describe, expectTypeOf, it } from "vitest";
import type { GwenEngineServices } from "@gwenjs/schema";
import { useService } from "../../src/system/runtime/define-system";

// Core's own engine keys stand for the test: its program holds `packages/app/src`, whose engine
// key table is a `Record<GwenEngineServiceKey, …>`, so a test-only key would break that table.
describe("engine services", () => {
  it("useService types an engine key", () => {
    expectTypeOf(useService("errors")).toEqualTypeOf<GwenEngineServices["errors"]>();
    expectTypeOf(useService("wasm:bridge")).toEqualTypeOf<GwenEngineServices["wasm:bridge"]>();
    expectTypeOf(useService("memory")).toEqualTypeOf<GwenEngineServices["memory"]>();
  });
});
