import { expectTypeOf, it } from "vitest";
import { defineConfig, type GwenUserConfig } from "../src/types.js";

it("features of defineConfig accepts known names and rejects an unknown one", () => {
  defineConfig({ features: { sceneHistory: true, hiddenHold: false } });
  const unknownName: { features: { sceneHistry: boolean } } = { features: { sceneHistry: true } };
  const notBoolean: { features: { sceneStack: string } } = { features: { sceneStack: "yes" } };
  expectTypeOf(unknownName).not.toExtend<GwenUserConfig>();
  expectTypeOf(notBoolean).not.toExtend<GwenUserConfig>();
});
