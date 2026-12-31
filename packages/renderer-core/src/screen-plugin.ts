/**
 * @file ScreenPlugin — tracks container size and computes per-viewport pixel dimensions.
 *
 * Registered automatically by the bootstrap, after the render host (`gwen:viewports`).
 * Can also be installed manually via `engine.use(ScreenPlugin())`.
 *
 * Where `indexedDB` exists, it also provides `saveStorage:default`, the storage `useSave` takes
 * when the game gives no `saveStorage`. A build with no `useSave` leaves it out.
 *
 * @example Zero-config browser usage (registered automatically)
 * ```ts
 * // gwen.config.ts — nothing needed, ScreenPlugin auto-detects ResizeObserver
 * export default defineConfig({})
 * ```
 *
 * @example Node.js / server
 * ```ts
 * import { definePlugin } from '@gwenjs/kit/plugin'
 * import { StaticSizeProvider } from '@gwenjs/renderer-core'
 * // A runtime plugin provides the `screenSizeProvider` service. Declare it in `plugins`.
 * export const ServerSize = definePlugin({ provides: ['screenSizeProvider'] }, () => ({
 *   name: 'server-size',
 *   setup(engine) {
 *     engine.provide('screenSizeProvider', StaticSizeProvider({ width: 1920, height: 1080 }))
 *   },
 * }))
 * ```
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { definePlugin, type GwenPluginDeclaration } from "@gwenjs/kit/plugin";
import { elementSizeProvider, holdObserved, StaticSizeProvider } from "./screen-size-providers.js";
import type { ScreenSizeProvider } from "./screen-size-providers.js";
import { ScreenErrorCodes } from "./screen-errors.js";
import { ScreenServiceImpl } from "./screen-service.js";
import { canvasOf, LayerManager, setHeldSize } from "./layer-manager.js";
import { indexedDbStorage } from "./indexed-db-storage.js";
import { SAVE_STORAGE } from "./save-feature.js";

/** Options accepted by `ScreenPlugin`. */
export interface ScreenPluginOptions {
  /**
   * Custom size provider. Wins over the `screenSizeProvider` service. When absent, `ScreenPlugin`
   * resolves the provider at `engine:init`:
   * - A plugin provided the `screenSizeProvider` service: uses it.
   * - Browser with `ResizeObserver`: follows the root bound to the `layerManager` (`document.body`,
   *   or the `container` of the render host). With no root, `document.documentElement`.
   * - No DOM / no `ResizeObserver`: logs a warning and uses `StaticSizeProvider({ width: 0, height: 0 })`.
   */
  sizeProvider?: ScreenSizeProvider;
}

type ScreenServiceKey = "screenService" | "saveStorage:default";

const screenPluginDeclaration: GwenPluginDeclaration<ScreenPluginOptions, ScreenServiceKey> = {
  // Chosen on the flag first: a build without the feature keeps the plain array.
  provides: SAVE_STORAGE
    ? () =>
        typeof indexedDB === "undefined"
          ? ["screenService"]
          : ["screenService", "saveStorage:default"]
    : ["screenService"],
  options: { defaults: {} },
};

/**
 * Runtime plugin that tracks the game container size and exposes per-viewport
 * pixel dimensions and world-space bounds through `useScreen()`.
 *
 * @example
 * ```ts
 * // Installed automatically — you do not need to call this manually.
 * await engine.use(ScreenPlugin())
 * ```
 */
export const ScreenPlugin = definePlugin(screenPluginDeclaration, (opts) => ({
  name: "gwen:screen",
  requires: { services: ["viewportManager"], optional: ["layerManager", "screenSizeProvider"] },
  setup(engine: GwenPluginEngine) {
    const log = engine.logger.child("renderer-core:screen");
    const viewports = engine.inject("viewportManager");
    const service = new ScreenServiceImpl(log, viewports);
    engine.provide("screenService", service);
    if (SAVE_STORAGE && typeof indexedDB !== "undefined") {
      engine.provide("saveStorage:default", indexedDbStorage());
    }

    // Resolved at `engine:init`, so a plugin installed after this one can still provide the service.
    let sizeProvider: ScreenSizeProvider | undefined;
    const resolveSizeProvider = (): ScreenSizeProvider => {
      const provided = opts.sizeProvider ?? engine.tryInject("screenSizeProvider");
      if (provided) return provided;
      if (typeof ResizeObserver !== "undefined" && typeof document !== "undefined") {
        // The render host binds it in its own `engine:init` hook, registered before this one.
        const layers = engine.tryInject("layerManager");
        const root = layers instanceof LayerManager ? layers.root : undefined;
        return elementSizeProvider(root ?? document.documentElement, true);
      }
      log.warn(
        `[${ScreenErrorCodes.ResizeObserverNotAvailable}] ` +
          (__GWEN_DEV__
            ? "No DOM, no sizeProvider option and no screenSizeProvider service. " +
              "Screen size will be { width: 0, height: 0 }. " +
              "Provide `screenSizeProvider` from a runtime plugin for non-browser environments."
            : "No screenSizeProvider: 0 by 0."),
      );
      return StaticSizeProvider({ width: 0, height: 0 });
    };

    // The last size and dpr sent to the renderers: the same three are not sent again.
    let sent: string | undefined;
    // The size a `ResizeObserver` reported. A canvas that takes it loses its picture, so it waits
    // for the next one, which draws it. With a render host and no canvas, it does not wait.
    let held: { width: number; height: number; dpr: number | undefined } | undefined;
    // True once an element provider takes part: its `getSize()` is then ahead of the renderers.
    let ofElement = false;
    // Record the size, then send it with its dpr to every renderer of the render host.
    const applySize = (width: number, height: number, dpr?: number): void => {
      held = undefined; // a later size stands
      service.setContainerSize(width, height, dpr);
      const layers = engine.tryInject("layerManager");
      if (!(layers instanceof LayerManager)) return;
      const ratio = service.devicePixelRatio;
      const next = `${width},${height},${ratio}`;
      if (next === sent) return;
      sent = next;
      layers.resize(width, height, ratio);
    };
    const giveHeld = (): void => {
      if (held !== undefined) applySize(held.width, held.height, held.dpr);
    };
    // Before the next picture reads it: at its first step, or at its render when it has none.
    // Hooked here and not at `engine:init`, so the hooks of a plugin installed later read it.
    engine.hooks.hook("engine:tick", giveHeld);
    engine.hooks.hook("engine:render", giveHeld);

    engine.hooks.hook("engine:init", () => {
      const provider = resolveSizeProvider();
      sizeProvider = provider;

      // Apply initial size
      const { width, height, dpr } = provider.getSize();
      applySize(width, height, dpr);

      const layers = engine.tryInject("layerManager");
      holdObserved(applySize, () => {
        ofElement = true;
        return (width, height, dpr) => {
          // Asked at each report: a surface mounts and unmounts while the game runs.
          if (layers instanceof LayerManager && canvasOf(layers) === undefined) {
            applySize(width, height, dpr);
          } else held = { width, height, dpr };
        };
      });
      if (layers instanceof LayerManager) {
        setHeldSize(layers, giveHeld);
        service.layers = layers;
      }

      // Subscribe to resize events — cleanup on engine:stop
      const cleanup = provider.subscribe(applySize);
      engine.hooks.hook("engine:stop", () => {
        service.layers = undefined;
        cleanup();
      });
    });

    // Refresh pixels when a viewport is added or takes a new region. Before engine:init there is
    // no provider yet: the size is applied at engine:init.
    const refreshPixels = (): void => {
      if (sizeProvider === undefined) return;
      // An element keeps the size last given to the renderers, until the next one.
      const { width, height } = ofElement
        ? { width: service.cw, height: service.ch }
        : sizeProvider.getSize();
      service.setContainerSize(width, height);
    };
    engine.hooks.hook("viewport:add", refreshPixels);
    engine.hooks.hook("viewport:resize", refreshPixels);

    // Clean up tracked info when a viewport is removed
    engine.hooks.hook("viewport:remove", ({ id }) => {
      service.removeViewport(id);
    });

    // Compute world bounds each frame — after CameraSystem writes CameraState in onAfterUpdate
    engine.hooks.hook("engine:afterTick", () => {
      service.computeAllBounds();
    });
  },
}));
