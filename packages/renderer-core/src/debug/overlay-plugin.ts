import { definePlugin } from "@gwenjs/kit/plugin";
import type {
  GwenPluginEngine,
  LayerHost,
  PhysicsDebug2D,
  SurfaceRendererService,
} from "@gwenjs/schema";
import { UnknownLayerError } from "../errors.js";
import { RENDERER_CONTRACT_VERSION } from "../types.js";
import { drawColliders } from "./draw.js";

const LAYER = "colliders";

/** A surface above every layer that draws the colliders of `debug`. */
function surface(name: string, debug: PhysicsDebug2D): SurfaceRendererService {
  let canvas: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null = null;
  let ratio = 1;
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: "surface",
    // The highest z-index a page takes: above every layer.
    layers: { [LAYER]: { order: 2_147_483_647, coordinate: "world" } },
    mount(container) {
      canvas = container.ownerDocument.createElement("canvas");
      context = canvas.getContext("2d");
      canvas.style.pointerEvents = "none";
      container.appendChild(canvas);
    },
    unmount: () => canvas?.remove(),
    resize(width, height, dpr) {
      if (canvas === undefined) return;
      ratio = dpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    },
    getLayerElement(layerName) {
      if (layerName !== LAYER || canvas === undefined) throw new UnknownLayerError(layerName, name);
      return canvas;
    },
    renderViews(views) {
      if (canvas === undefined || context === null) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      drawColliders(context, views, views.length === 0 ? [] : debug.colliders(), ratio);
    },
  };
}

/** Renderers are told apart by name: two engines may share one root element. */
let installs = 0;

/**
 * `gwen:collider-overlay`: draws the `physics2d:debug` colliders over the game, under its cameras.
 * With no debug service at `engine:init`, or one that is not `visible`, it mounts nothing.
 */
export const ColliderOverlayPlugin = definePlugin(() => {
  installs += 1;
  const name = `gwen:collider-overlay:${installs}`;
  let layers: LayerHost | undefined;
  return {
    name: "gwen:collider-overlay",
    requires: { services: ["layerManager"] },
    setup(engine: GwenPluginEngine) {
      layers = engine.inject("layerManager");
      engine.hooks.hook("engine:init", () => {
        const debug = engine.tryInject("physics2d:debug");
        if (debug?.visible) layers?.register(surface(name, debug));
      });
    },
    teardown() {
      layers?.unregister(name);
    },
  };
});
