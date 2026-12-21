import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/index";
import { definePrefab } from "../../src/actor/runtime/define-prefab";

const Pos = defineComponent({
  name: "NoExtensionsPos",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

describe("definePrefab", () => {
  it("a prefab has no extensions member, empty or not", () => {
    expect("extensions" in definePrefab([Pos])).toBe(false);
    expect("extensions" in definePrefab([])).toBe(false);
  });
});
