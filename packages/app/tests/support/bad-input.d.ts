import type { AnyGwenModule } from "@gwenjs/schema";
import type { GwenUserConfig } from "../../src/types.js";

export function addPluginUnchecked(kit: unknown, value: unknown): void;
export function addSourceTransformUnchecked(kit: unknown, value: unknown): void;
export function useFeatureUnchecked(kit: unknown, value: unknown): void;
export function moduleWithFeaturesUnchecked(
  name: string,
  features: unknown,
  setup?: AnyGwenModule["setup"],
): AnyGwenModule;
export function removePrototypePollution(): void;
export function configWithModulesUnchecked(modules: unknown): GwenUserConfig;
