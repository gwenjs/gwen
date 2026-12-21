import { expectTypeOf, it } from "vitest";

import { definePrefab } from "../../src/actor/runtime/define-prefab";

it("definePrefab refuses an extensions option", () => {
  expectTypeOf<Parameters<typeof definePrefab>["length"]>().toEqualTypeOf<1>();
});
