/**
 * `set.row(C)` of a prefab `init` is the row of `C`, and refuses a component the prefab does not
 * hold.
 */
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types, type InferComponent } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";

const Pos = defineComponent({ name: "P3RowPos", schema: { x: Types.f32, at: Types.vec2 } });
const Other = defineComponent({ name: "P3RowOther", schema: { o: Types.f32 } });

it("row type", () => {
  definePrefab([Pos], {
    init: (_p: void, set) => {
      expectTypeOf(set.row(Pos)).toEqualTypeOf<InferComponent<typeof Pos>>();
    },
  });
});

it("row refuses outsider", () => {
  definePrefab([Pos], {
    init: (_p: void, set) => {
      // The parameter is the message, so `set.row(Other)` is a type error.
      expectTypeOf(set.row<typeof Other>)
        .parameter(0)
        .toEqualTypeOf<'set(): component "P3RowOther" is not in the prefab'>();
    },
  });
});

it("row has no unknown field", () => {
  definePrefab([Pos], {
    init: (_p: void, set) => {
      expectTypeOf(set.row(Pos)).not.toHaveProperty("z");
    },
  });
});
