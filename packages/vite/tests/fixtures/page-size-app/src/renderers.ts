/** The smallest renderers of each kind, registered through the public API. */
import { definePlugin } from "@gwenjs/kit/plugin";
import {
  defineRendererService,
  RENDERER_CONTRACT_VERSION,
  type RendererService,
} from "@gwenjs/renderer-core";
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

interface Paint {
  name: string;
  order: number;
  colour: string;
  /** The left of a square of 100px. Unset: the whole layer is painted. */
  left?: number;
}

/** A world layer, so it gets the pointer. Its one layer is `<name>:paint`. */
const Painted = defineRendererService<Paint>(({ name, order, colour, left }) => ({
  name,
  layers: { paint: { order, coordinate: "world" } },
  createElement() {
    const layer = document.createElement("div");
    if (left === undefined) {
      layer.style.background = colour;
      return layer;
    }
    const square = layer.appendChild(document.createElement("div"));
    square.style.cssText = `position:absolute;top:0;left:${left}px;width:100px;height:100px`;
    square.style.background = colour;
    return layer;
  },
  mount({ getLayer }) {
    getLayer("paint");
  },
  unmount() {},
  resize() {},
}));

export type Kind = "dom" | "surface" | "both" | "under" | "stack";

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
  if (kind === "under" || kind === "stack") {
    layers.register(Painted({ name: "under", order: -1, colour: "rgb(255, 0, 0)" }));
  }
  if (kind === "stack") {
    layers.register(Painted({ name: "zero", order: 0, colour: "rgb(0, 255, 0)", left: 0 }));
    layers.register(Painted({ name: "above", order: 1, colour: "rgb(255, 255, 0)", left: 200 }));
  }
}
