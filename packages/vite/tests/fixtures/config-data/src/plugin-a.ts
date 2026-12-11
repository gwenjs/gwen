import { definePlugin } from "@gwenjs/kit/plugin";

Reflect.set(globalThis, "__fixtureLoaded", true);

export const PluginA = definePlugin((_options: { tag: string }) => ({
  name: "fixture:a",
  setup() {},
}));
