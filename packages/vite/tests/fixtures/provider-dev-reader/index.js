/** A package that reads the contract `visual`, whoever implements it. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { read } from "#gwen/visual";

export const ReaderPlugin = definePlugin(() => ({
  name: "provider-dev:reader",
  setup(engine) {
    engine.hooks.hook("engine:render", () => {
      globalThis.__providerDevVisual = read();
    });
  },
}));
