/** The smallest renderers of each kind, registered through the public API. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { RENDERER_CONTRACT_VERSION, type RendererService } from "@gwenjs/renderer-core";
import type { GwenPluginEngine } from "@gwenjs/schema";

let count = 0;

function domRenderer(): RendererService {
  const layer = document.createElement("div");
  return {
    name: `dom-${count++}`,
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers: { hud: { order: 100 } },
    getLayerElement: () => layer,
    mount() {},
    unmount() {},
    resize() {},
  };
}

function surfaceRenderer(): RendererService {
  const canvas = document.createElement("canvas");
  return {
    name: `surface-${count++}`,
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: "surface",
    layers: { scene: { order: 0, coordinate: "world" } },
    getLayerElement: () => canvas,
    mount() {},
    unmount() {},
    resize() {},
    renderViews() {},
  };
}

export type Kind = "dom" | "surface" | "both";

export const Renderers = definePlugin({ provides: [] }, () => ({
  name: "page-size:renderers",
  requires: { services: ["layerManager"] },
  setup(engine: GwenPluginEngine) {
    const kind = new URLSearchParams(location.search).get("layer");
    register(engine, kind);
  },
}));

export function register(engine: GwenPluginEngine, kind: string | null): void {
  const layers = engine.inject("layerManager");
  if (kind === "dom" || kind === "both") layers.register(domRenderer());
  if (kind === "surface" || kind === "both") layers.register(surfaceRenderer());
}
