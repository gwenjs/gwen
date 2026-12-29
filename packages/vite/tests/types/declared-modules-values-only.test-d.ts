import { expectTypeOf, it } from "vitest";
import type { GwenModuleBare, GwenModuleCall } from "@gwenjs/kit/module";
import type { VariantGuardOptions } from "../../src/transforms/variant-guard.js";

type Declared = VariantGuardOptions["declaredModules"][number];

it("a module value in declaredModules is a type error", () => {
  expectTypeOf<Declared>().toEqualTypeOf<string>();
  expectTypeOf<GwenModuleCall>().not.toExtend<Declared>();
  expectTypeOf<GwenModuleBare>().not.toExtend<Declared>();
});
