import { definePlugin } from "@gwenjs/kit/plugin";
import { maxEntities } from "./limits";

/** Declared in `gwen.config.ts`: the browser holds it, and nothing above it accepts a change. */
export const LimitsPlugin = definePlugin(() => ({
  name: "hmr:limits",
  setup() {
    Reflect.set(globalThis, "__limits", maxEntities);
  },
}));
