import { describe, expectTypeOf, it } from "vitest";
import type { PluginDeclaration } from "@gwenjs/schema";

type OptionsFrom = NonNullable<PluginDeclaration["optionsFrom"]>;

describe("PluginDeclaration.optionsFrom", () => {
  it("optionsFrom takes a config key or a field map, refuses other values and allows options beside it", () => {
    expectTypeOf<PluginDeclaration>().toHaveProperty("optionsFrom");
    expectTypeOf<OptionsFrom>().toEqualTypeOf<
      string | { readonly [optionField: string]: string }
    >();
    expectTypeOf<{ src: string; optionsFrom: string }>().toExtend<PluginDeclaration>();
    expectTypeOf<{ src: string; optionsFrom: { size: string } }>().toExtend<PluginDeclaration>();
    expectTypeOf<{ src: string }>().toExtend<PluginDeclaration>();
    expectTypeOf<number>().not.toExtend<OptionsFrom>();
    expectTypeOf<boolean>().not.toExtend<OptionsFrom>();
    expectTypeOf<{ size: { key: string } }>().not.toExtend<OptionsFrom>();
    expectTypeOf<{ size: number }>().not.toExtend<OptionsFrom>();
    expectTypeOf<string[]>().not.toExtend<OptionsFrom>();
    expectTypeOf<{ src: string; optionsFrom: number }>().not.toExtend<PluginDeclaration>();
    expectTypeOf<{
      src: string;
      options: unknown;
      optionsFrom: string;
    }>().toExtend<PluginDeclaration>();
  });
});
