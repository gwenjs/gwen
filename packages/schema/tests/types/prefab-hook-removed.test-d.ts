import { expectTypeOf, it } from "vitest";

import type { GwenRuntimeHooks } from "../../src/index";

it("prefab:instantiate is not a runtime hook key", () => {
  expectTypeOf<
    "prefab:instantiate" extends keyof GwenRuntimeHooks ? true : false
  >().toEqualTypeOf<false>();
});
