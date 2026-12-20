import { useEngine, useHook } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import { Tally } from "../components/Tally";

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
    // An entity no scene owns: made here, at runtime, never by a scene or an actor.
    let outsideId: ReturnType<typeof engine.createEntity> | undefined;
    window.__outside = {
      make(value) {
        outsideId = engine.createEntity();
        engine.addComponent(outsideId, Tally, { value });
        return String(outsideId);
      },
      read() {
        if (outsideId === undefined) return undefined;
        return { id: String(outsideId), value: engine.getComponent(outsideId, Tally)?.value };
      },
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
    delete window.__outside;
  },
}));
