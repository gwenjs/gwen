import { useEngine, useHook } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin(() => ({
  name: "hmr:probe",
  setup() {
    const log = globalThis.__pluginLog ?? [];
    log.push("setup:v1");
    globalThis.__pluginLog = log;
    const engine = useEngine();
    useHook("scene:enter", (name) => {
      globalThis.__scene = name;
    });
    useHook("engine:state-change", (payload) => {
      globalThis.__state = payload.to;
    });
    window.__go = () => {
      void engine.inject("scenes").replace("level");
    };
    window.__goMenu = () => {
      void engine.inject("scenes").replace("menu");
    };
    window.__hmrProbe = {
      snapshot() {
        const stats = engine.getStats();
        return {
          state: globalThis.__state ?? "idle",
          scene: globalThis.__scene ?? null,
          entityCount: stats.entityCount,
          frameCount: stats.frameCount,
        };
      },
    };
  },
  teardown() {
    const log = globalThis.__pluginLog ?? [];
    log.push("teardown:v1");
    globalThis.__pluginLog = log;
    delete window.__hmrProbe;
  },
}));
