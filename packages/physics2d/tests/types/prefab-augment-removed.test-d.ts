import { expectTypeOf, it } from "vitest";
import type { GwenPrefabExtensions } from "@gwenjs/schema";
import "../../src/augment";

it("GwenPrefabExtensions has no typed physics2d key", () => {
  expectTypeOf<GwenPrefabExtensions["physics2d"]>().toBeUnknown();
});
