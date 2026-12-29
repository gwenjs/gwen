import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenFeatureDeclaration,
  GwenFeatureName,
  GwenFeatureRegistry,
  GwenFeatureRule,
  GwenFeaturesConfig,
  GwenModuleFeature,
} from "@gwenjs/schema";

// A refusal is asserted on the type: `not.toExtend` is false when the value would compile.
describe("features types", () => {
  it("GwenFeaturesConfig refuses a misspelled name and accepts the empty object", () => {
    expectTypeOf<{ sceneHistry: true }>().not.toExtend<GwenFeaturesConfig>();
    expectTypeOf<Record<never, never>>().toExtend<GwenFeaturesConfig>();
    expectTypeOf<{ sceneHistory: true; hiddenHold: false }>().toExtend<GwenFeaturesConfig>();
  });

  it("GwenFeaturesConfig refuses a non-boolean value", () => {
    expectTypeOf<{ sceneHistory: string }>().not.toExtend<GwenFeaturesConfig>();
    expectTypeOf<GwenFeaturesConfig["sceneHistory"]>().toEqualTypeOf<boolean | undefined>();
  });

  it("GwenFeatureName equals the ten engine feature literals", () => {
    expectTypeOf<GwenFeatureName>().not.toBeAny();
    expectTypeOf<GwenFeatureName>().not.toBeNever();
    expectTypeOf<GwenFeatureName>().toEqualTypeOf<
      | "scenes"
      | "sceneNavigation"
      | "sceneStack"
      | "sceneKeepAlive"
      | "sceneGuards"
      | "scenePreload"
      | "sceneHistory"
      | "simulationHold"
      | "hiddenHold"
      | "prefabInit"
      | "actorWithoutPrefab"
      | "actorPlace3d"
    >();
    expectTypeOf<keyof GwenFeatureRegistry>().toEqualTypeOf<GwenFeatureName>();
    expectTypeOf<GwenFeatureRegistry[GwenFeatureName]>().toEqualTypeOf<boolean>();
  });

  it("an undeclared feature key is refused without augmentation", () => {
    expectTypeOf<{ audioTimeScale: true }>().not.toExtend<GwenFeaturesConfig>();
    expectTypeOf<"audioTimeScale">().not.toExtend<GwenFeatureName>();
  });

  it("GwenFeatureDeclaration flag needs the __GWEN_ template", () => {
    expectTypeOf<{
      name: "audioTimeScale";
      flag: "__GWEN_AUDIO_TIMESCALE__";
    }>().toExtend<GwenFeatureDeclaration>();
    expectTypeOf<{
      name: "audioTimeScale";
      flag: "AUDIO_TIMESCALE";
    }>().not.toExtend<GwenFeatureDeclaration>();
    expectTypeOf<GwenFeatureDeclaration["flag"]>().toEqualTypeOf<
      `__GWEN_${string}__` | undefined
    >();
  });

  it("GwenModuleFeature and GwenFeatureRule are exported by the index and typed", () => {
    expectTypeOf<"scenes">().toExtend<GwenModuleFeature>();
    expectTypeOf<{ name: "audioTimeScale" }>().toExtend<GwenModuleFeature>();
    expectTypeOf<"scens">().not.toExtend<GwenModuleFeature>();
    expectTypeOf<{ import: "useAsset"; from: "@gwenjs/assets" }>().toExtend<GwenFeatureRule>();
    expectTypeOf<{
      call: "defineScene";
      from: "@gwenjs/core";
      option: "keepAlive";
      value: true;
    }>().toExtend<GwenFeatureRule>();
    expectTypeOf<GwenFeatureRule>().not.toBeAny();
  });
});

// A `call` rule with no `option` compares one argument with a value: it needs both.
type AssetCall = { call: "defineAsset"; from: "@gwenjs/assets" };
expectTypeOf<AssetCall & { argument: 0; value: "image" }>().toExtend<GwenFeatureRule>();
expectTypeOf<AssetCall & { argument: 1; value: -1; what: "x" }>().toExtend<GwenFeatureRule>();
expectTypeOf<AssetCall & { argument: 0 }>().not.toExtend<GwenFeatureRule>();
expectTypeOf<AssetCall & { value: "image" }>().not.toExtend<GwenFeatureRule>();
expectTypeOf<AssetCall>().not.toExtend<GwenFeatureRule>();
