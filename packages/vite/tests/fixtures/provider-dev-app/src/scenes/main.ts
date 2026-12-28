import { defineScene } from "@gwenjs/core/scene";
import { RenderHostPlugin } from "@gwenjs/renderer-core";

declare global {
  var __providerDevGameHost: unknown;
}

export const main = defineScene("main", () => {
  globalThis.__providerDevGameHost = RenderHostPlugin;
});
