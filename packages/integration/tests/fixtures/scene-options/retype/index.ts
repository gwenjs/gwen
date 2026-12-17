import type { GwenSceneOptions } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenSceneOptions {
    overlay?: boolean;
  }
}

export type Retyped = GwenSceneOptions;
