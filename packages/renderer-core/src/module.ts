/**
 * @file GWEN Module for @gwenjs/renderer-core.
 *
 * The app loads this module in every project, as a default module. It declares the
 * `gwen:viewports` and `gwen:screen` plugins the entry installs before the `plugins` of the config,
 * and it types the `viewports` key of `gwen.config.ts`. The key stays reserved in the app: this
 * module claims no `configKey`. The screen size is not a config key: a runtime plugin provides
 * the `screenSizeProvider` service.
 *
 * ```ts
 * export default defineConfig({
 *   viewports: { p1: { x: 0, y: 0, width: 0.5, height: 1 } },
 * })
 * ```
 */

import { defineGwenModule } from "@gwenjs/kit/module";
import type { ViewportRegion } from "./camera-types.js";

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
    // `gwen:viewports` reads its options from the `viewports` key. `gwen:screen` takes none.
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
      provides: ["screenService"],
    });
  },
});
