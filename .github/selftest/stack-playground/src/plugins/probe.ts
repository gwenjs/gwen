import { useEngine, useHook } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";

export interface StackSnapshot {
  state: string;
  frames: number;
  errors: string[];
  services: string[];
}

declare global {
  interface Window {
    __stackProbe?: { snapshot(): StackSnapshot };
  }
}

/** Contract services the satellites provide. The page reports which of them an engine holds. */
function providedServices(): string[] {
  const engine = useEngine();
  const found: string[] = [];
  const probes: [string, () => unknown][] = [
    ["renderer:html", () => engine.inject("renderer:html")],
    ["renderer:three", () => engine.inject("renderer:three")],
    ["assets", () => engine.inject("assets")],
  ];
  for (const [name, read] of probes) {
    try {
      read();
      found.push(name);
    } catch {
      // Not installed.
    }
  }
  return found;
}

export default definePlugin(() => ({
  name: "stack-playground:probe",
  setup() {
    let state = "idle";
    let frames = 0;
    const errors: string[] = [];
    useHook("engine:state-change", (payload) => {
      state = payload.to;
    });
    useHook("engine:after-update", () => {
      frames += 1;
    });
    useHook("engine:error", (payload) => {
      errors.push(`${payload.code}: ${payload.message}`);
    });
    useHook("engine:start", () => {
      const services = providedServices();
      window.__stackProbe = { snapshot: () => ({ state, frames, errors: [...errors], services }) };
    });
  },
}));
