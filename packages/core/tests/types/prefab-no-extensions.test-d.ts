import { expectTypeOf, it } from "vitest";

import { Types, defineComponent } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type { PrefabOptions } from "../../src/actor/runtime/define-prefab";

const Pos = defineComponent({ name: "NoExtPos", schema: { x: Types.f32 }, defaults: { x: 0 } });

it("definePrefab refuses an extensions option", () => {
  // @ts-expect-error `extensions` is not an option of definePrefab
  definePrefab([Pos], { extensions: [] });
  expectTypeOf<PrefabOptions<void, never>>().not.toHaveProperty("extensions");
  expectTypeOf<Parameters<typeof definePrefab>["length"]>().toEqualTypeOf<1 | 2>();
});
