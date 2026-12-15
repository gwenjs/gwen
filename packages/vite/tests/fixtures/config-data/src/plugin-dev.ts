import { definePlugin } from "@gwenjs/kit/plugin";

declare global {
  var __configDevOnlyTag: string | undefined;
}

export const PluginDev = definePlugin((options: { tag: string }) => ({
  name: "fixture:dev",
  setup() {
    globalThis.__configDevOnlyTag = options.tag;
  },
}));
