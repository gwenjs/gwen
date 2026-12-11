import { definePlugin } from "@gwenjs/kit/plugin";

export const PluginDev = definePlugin((options: { tag: string }) => ({
  name: "fixture:dev",
  setup() {
    Reflect.set(globalThis, "config-dev-only-sentinel", options.tag);
  },
}));
