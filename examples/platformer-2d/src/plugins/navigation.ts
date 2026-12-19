import { useEngine, useHook } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin(() => ({
  name: "example:navigation",
  setup() {
    const engine = useEngine();
    useHook("game:start", () => {
      void engine.inject("scenes").replace("level");
    });
    useHook("game:interpolation", () => {
      void engine.inject("scenes").replace("interpolation");
    });
  },
}));
