import type { GwenModule } from "@gwenjs/schema";

export function addPluginUnchecked(kit: unknown, value: unknown): void;
export function addSourceTransformUnchecked(kit: unknown, value: unknown): void;
export function useFeatureUnchecked(kit: unknown, value: unknown): void;
export function moduleWithFeaturesUnchecked(
  name: string,
  features: unknown,
  setup?: GwenModule["setup"],
): GwenModule;
export function removePrototypePollution(): void;
