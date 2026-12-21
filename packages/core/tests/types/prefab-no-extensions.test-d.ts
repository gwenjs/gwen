import { it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";

const Pos = defineComponent({
  name: "NoExtensionsTypePos",
  schema: { x: Types.f32 },
});

it("definePrefab refuses an extensions option", () => {
  // @ts-expect-error definePrefab takes no options
  definePrefab([Pos], { extensions: {} });
});
