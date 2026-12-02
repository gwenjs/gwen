import { expectTypeOf } from "vitest";

import type { ChunkColumns } from "../../src/engine/chunk-query";
import { defineComponent, Types, type InferComponent } from "../../src/schema";

const Follower = defineComponent({
  name: "EntityFieldTypeFollower",
  schema: { target: Types.entity },
});

expectTypeOf<InferComponent<typeof Follower>>().toEqualTypeOf<{
  target: { index: number; generation: number };
}>();

expectTypeOf<ChunkColumns<typeof Follower>["target"]>().toEqualTypeOf<{
  readonly index: Uint32Array;
  readonly generation: Uint32Array;
}>();

// A u64 field stays absent from the chunk columns next to an entity field.
const Mixed = defineComponent({
  name: "EntityFieldTypeMixed",
  schema: { big: Types.u64, target: Types.entity },
});

expectTypeOf<keyof ChunkColumns<typeof Mixed>>().toEqualTypeOf<"target">();
