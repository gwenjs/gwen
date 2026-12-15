import { definePlugin } from "@gwenjs/kit/plugin";

declare global {
  var __fixtureLoaded: boolean | undefined;
}

globalThis.__fixtureLoaded = true;

export const PluginA = definePlugin((_options: { tag: string }) => ({
  name: "fixture:a",
  setup() {},
}));
