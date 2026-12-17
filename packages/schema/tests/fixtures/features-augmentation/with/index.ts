import type { GwenFeaturesConfig } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenFeatureRegistry {
    audioTimeScale: boolean;
  }
}

export const features: GwenFeaturesConfig = { audioTimeScale: true };
