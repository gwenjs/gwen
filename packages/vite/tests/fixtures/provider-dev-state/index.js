/** A package with a module state: its own plugin shows what an importer wrote in it. */
import { definePlugin } from "@gwenjs/kit/plugin";

const written = [];

export function write(value) {
  written.push(value);
}

export const StatePlugin = definePlugin(() => ({
  name: "provider-dev:state",
  setup(engine) {
    engine.hooks.hook("engine:render", () => {
      globalThis.__providerDevState = written.join();
    });
  },
}));
