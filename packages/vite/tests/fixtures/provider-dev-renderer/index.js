/** Stands for a renderer package: it imports `@gwenjs/renderer-core`, as the renderers do. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { RenderHostPlugin } from "@gwenjs/renderer-core";

export const RendererProbePlugin = definePlugin(() => ({
  name: "provider-dev:renderer",
  setup() {
    globalThis.__providerDevPackageHost = RenderHostPlugin;
  },
}));
