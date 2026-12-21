import { expectTypeOf, it } from "vitest";

import type { GwenRuntimeHooks } from "../../src/index";
// @ts-expect-error GwenPrefabExtensions is gone from the entry
import type { GwenPrefabExtensions } from "../../src/index";

it("prefab:instantiate is not a runtime hook key", () => {
  expectTypeOf<
    "prefab:instantiate" extends keyof GwenRuntimeHooks ? true : false
  >().toEqualTypeOf<false>();
});

it("GwenPrefabExtensions is not exported", () => {
  expectTypeOf<GwenPrefabExtensions>().toBeAny();
});
