import { expectTypeOf, it } from "vitest";

import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type { PrefabOptions } from "../../src/actor/runtime/define-prefab";

it("definePrefab refuses an extensions option", () => {
  expectTypeOf<PrefabOptions<void, never>>().not.toHaveProperty("extensions");
  expectTypeOf<Parameters<typeof definePrefab>["length"]>().toEqualTypeOf<1 | 2>();
});
