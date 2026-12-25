import { definePlugin } from "@gwenjs/kit/plugin";
import type {
  ColliderOverlayService,
  PhysicsDebug2D,
  SurfaceRendererService,
} from "@gwenjs/schema";
import { UnknownLayerError } from "../errors.js";
import { RENDERER_CONTRACT_VERSION } from "../types.js";
import { drawColliders } from "./draw.js";

const LAYER = "colliders";

/** A surface above every layer that draws the colliders and rays of `debug`. */
function surface(name: string, debug: PhysicsDebug2D): SurfaceRendererService {
  let canvas: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null = null;
  let ratio = 1;
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    kind: "surface",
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
      // With no view, nothing is read.
      const world = views.length === 0 ? undefined : debug;
      drawColliders(context, views, world?.colliders() ?? [], world?.rays() ?? [], ratio);
    },
  };
}

/** F2 alone, not held, and not typed into a field. */
function isToggleKey(event: KeyboardEvent): boolean {
  const { key, repeat, ctrlKey, altKey, metaKey, shiftKey } = event;
  if (key !== "F2" || repeat || ctrlKey || altKey || metaKey || shiftKey) return false;
  // The start of the path: the field inside a shadow root, not the host of that root.
  const [target] = event.composedPath();
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
  return !(target instanceof HTMLElement && target.isContentEditable);
}

/** Renderers are told apart by name: two engines may share one root element. */
let installs = 0;

/**
 * `gwen:collider-overlay`: draws the `physics2d:debug` colliders and rays over the game, under its
 * cameras.
 * It provides `colliderOverlay`, which shows and hides them, as the F2 key does.
 * With no debug service at `engine:init` it mounts nothing and listens to no key.
 */
export const ColliderOverlayPlugin = definePlugin({ provides: ["colliderOverlay"] }, () => {
  installs += 1;
  const name = `gwen:collider-overlay:${installs}`;
  let close: (() => void) | undefined;
  return {
    name: "gwen:collider-overlay",
    requires: { services: ["layerManager"] },
    setup(engine) {
      const layers = engine.inject("layerManager");
      const page = typeof window === "undefined" ? undefined : window;
      /** Set from `engine:init` to the teardown, when the engine has the service. */
      let debug: PhysicsDebug2D | undefined;
      /** Until `engine:init`, what `toggle` asked for. After it, what is shown. */
      let shown: boolean | undefined;

      // A hidden overlay is not registered: no canvas, and no work per frame.
      const apply = (): void => {
        if (debug === undefined) return;
        if (!shown) layers.unregister(name);
        else if (!layers.has(name)) layers.register(surface(name, debug));
      };
      const overlay: ColliderOverlayService = {
        get visible() {
          return debug !== undefined && shown === true;
        },
        toggle(visible) {
          shown = visible ?? !shown;
          apply();
        },
      };
      const onKey = (event: KeyboardEvent): void => {
        if (isToggleKey(event)) overlay.toggle();
      };

      engine.provide("colliderOverlay", overlay);
      engine.hooks.hook("engine:init", () => {
        debug = engine.tryInject("physics2d:debug");
        if (debug === undefined) return;
        shown ??= debug.visible;
        apply();
        page?.addEventListener("keydown", onKey);
      });
      close = () => {
        page?.removeEventListener("keydown", onKey);
        layers.unregister(name);
        debug = undefined;
      };
    },
    teardown() {
      close?.();
    },
  };
});
