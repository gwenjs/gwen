import { describe, expectTypeOf, it } from "vitest";
import type { AnyGwenModule, GwenModule, GwenModuleDefinition } from "@gwenjs/schema";

describe("module Options default", () => {
  it("GwenModuleDefinition with no type argument takes no option keys", () => {
    type Definition = GwenModuleDefinition;
    type Defaults = NonNullable<Definition["defaults"]>;
    type SetupOptions = Parameters<Definition["setup"]>[0];
    expectTypeOf<{ anything: number }>().not.toExtend<Defaults>();
    expectTypeOf<{ anything: number }>().not.toExtend<SetupOptions>();
    expectTypeOf<Record<string, never>>().toExtend<SetupOptions>();
  });

  it("GwenModule and GwenModuleFeaturesFn with no type argument take no option keys", () => {
    type ModuleOptions = Parameters<GwenModule["setup"]>[0];
    // GwenModuleFeaturesFn is not exported: reach it through the `features` field.
    type FeaturesFn = Extract<NonNullable<GwenModule["features"]>, (...args: never[]) => unknown>;
    type FeaturesOptions = Parameters<FeaturesFn>[0];
    expectTypeOf<{ anything: number }>().not.toExtend<ModuleOptions>();
    expectTypeOf<{ anything: number }>().not.toExtend<FeaturesOptions>();
  });

  it("a typed GwenModule assigns to AnyGwenModule", () => {
    expectTypeOf<GwenModule<{ o: boolean }>>().toExtend<AnyGwenModule>();
    expectTypeOf<AnyGwenModule>().not.toBeAny();
    expectTypeOf<AnyGwenModule>().toEqualTypeOf<GwenModule<Record<string, unknown>>>();
  });
});
