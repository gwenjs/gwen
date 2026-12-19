import { expectTypeOf, it } from "vitest";
import { useDynamicBody, useStaticBody } from "../../src/index.js";

it("body composables take the core 2d options", () => {
  type StaticOptions = import("@gwenjs/physics-core").StaticBodyOptions<"2d">;
  type DynamicOptions = import("@gwenjs/physics-core").DynamicBodyOptions<"2d">;

  expectTypeOf<NonNullable<Parameters<typeof useStaticBody>[0]>>().toEqualTypeOf<StaticOptions>();
  expectTypeOf<NonNullable<Parameters<typeof useDynamicBody>[0]>>().toEqualTypeOf<DynamicOptions>();
});
