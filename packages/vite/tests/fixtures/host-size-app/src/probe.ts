/** A surface renderer that writes what it is told in `__log`. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { RENDERER_CONTRACT_VERSION, type RendererService } from "@gwenjs/renderer-core";
import type { GwenPluginEngine } from "@gwenjs/schema";

function write(line: string): void {
  const log = (globalThis.__log ??= []);
  if (log.at(-1) !== line) log.push(line);
}

export function probe(name: string, css?: "px"): RendererService {
  const canvas = document.createElement("canvas");
  canvas.id = `canvas-${name}`;
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: "surface",
    layers: { scene: { order: 0, coordinate: "world" } },
    getLayerElement: () => canvas,
    mount() {},
    unmount() {},
    resize(width, height, dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (css === "px") {
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      write(`resize ${name} ${width}x${height}@${dpr}`);
    },
    renderViews() {
      write(`render ${name}`);
    },
  };
}

/** The renderer of the game of the page, on `body`. `?canvas=px` sizes its canvas in pixels. */
export const PageProbe = definePlugin({ provides: [] }, () => ({
  name: "host-size:probe",
  requires: { services: ["layerManager"] },
  setup(engine: GwenPluginEngine) {
    const px = new URLSearchParams(location.search).get("canvas") === "px";
    engine.inject("layerManager").register(probe("page", px ? "px" : undefined));
  },
}));
