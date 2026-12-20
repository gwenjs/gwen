import { expectTypeOf, it } from "vitest";
import type { GwenModuleBare, GwenModuleCall } from "@gwenjs/kit/module";
import type { VariantGuardOptions } from "../../src/transforms/variant-guard.js";

type Declared = VariantGuardOptions["declaredModules"][number];

it("a string in declaredModules is a type error", () => {
  expectTypeOf<Declared>().toEqualTypeOf<GwenModuleCall | GwenModuleBare>();
  expectTypeOf<string>().not.toExtend<Declared>();
});
