/**
 * @file GWEN Module for @gwenjs/renderer-core.
 *
 * The app loads this module in every project, as a default module. It declares the
 * `gwen:viewports` and `gwen:screen` plugins the entry installs before `gwenConfig.plugins`,
 * and it types the `viewports` and `screen` keys of `gwen.config.ts`. Both keys stay
 * reserved in the app: this module claims no `configKey`.
 *
 * ```ts
 * export default defineConfig({
 *   viewports: { p1: { x: 0, y: 0, width: 0.5, height: 1 } },
 * })
 * ```
 */

import { defineGwenModule } from "@gwenjs/kit/module";
import type { ViewportRegion } from "./camera-types.js";
import type { ScreenSizeProvider } from "./screen-size-providers.js";

declare module "@gwenjs/schema" {
  interface GwenModuleOptions {
    /**
     * Static viewport declarations — normalized [0–1] screen regions.
     *
     * `RenderHostPlugin` registers them when it is installed.
     * If absent, a default fullscreen `'main'` viewport is created automatically.
     *
     * @example
     * ```ts
     * // Split-screen
     * viewports: {
     *   p1: { x: 0,   y: 0, width: 0.5, height: 1 },
     *   p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
     * }
     * ```
     */
    viewports?: Record<string, ViewportRegion>;

    /**
     * Screen size configuration. By default, `ScreenPlugin` auto-detects the environment:
     * - Browser with `ResizeObserver`: uses `BrowserSizeProvider()` on `document.documentElement`.
     * - No DOM: logs a warning and uses size `{ width: 0, height: 0 }`.
     *
     * Provide a `sizeProvider` to override this behaviour for Node.js servers,
     * Electron apps, or embedded games with a specific container element.
     *
     * @example Node.js game server
     * ```ts
     * import { StaticSizeProvider } from '@gwenjs/renderer-core'
     * screen: { sizeProvider: StaticSizeProvider({ width: 1920, height: 1080 }) }
     * ```
     */
    screen?: {
      sizeProvider?: ScreenSizeProvider;
    };
  }
}

export default defineGwenModule({
  meta: { name: "@gwenjs/renderer-core" },
  async setup(_options, kit) {
    kit.addAutoImports([
      { name: "useScreen", from: "@gwenjs/renderer-core" },
      { name: "useCameraManager", from: "@gwenjs/renderer-core" },
      { name: "useViewportManager", from: "@gwenjs/renderer-core" },
    ]);
    // The options are run-time values of the config (`screen.sizeProvider` is an object
    // with methods), so each plugin reads them from the config key, not from JSON.
    kit.addPlugin({
      src: "@gwenjs/renderer-core",
      export: "RenderHostPlugin",
      name: "gwen:viewports",
      optionsFrom: { viewports: "viewports" },
      provides: ["viewportManager", "cameraManager", "layerManager"],
    });
    kit.addPlugin({
      src: "@gwenjs/renderer-core",
      export: "ScreenPlugin",
      name: "gwen:screen",
      optionsFrom: "screen",
      provides: ["screenService"],
    });
  },
});
