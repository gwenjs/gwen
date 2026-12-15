import { definePlugin } from "@gwenjs/kit/plugin";

declare global {
  var __configDevOnly: { sentinel: string; tag: string } | undefined;
}

export const PluginDev = definePlugin((options: { tag: string }) => ({
  name: "fixture:dev",
  setup() {
    globalThis.__configDevOnly = { sentinel: "config-dev-only-sentinel", tag: options.tag };
  },
}));
