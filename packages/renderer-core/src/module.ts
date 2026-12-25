/**
 * @file GWEN Module for @gwenjs/renderer-core.
 *
 * The app loads this module in every project, as a default module. It declares the
 * `gwen:viewports` and `gwen:screen` plugins the entry installs before the `plugins` of the config,
 * and the dev-only `gwen:collider-overlay`,
 * and it reads the `viewports` key of `gwen.config.ts`, typed by `GwenUserConfig` in the app. The
 * key stays reserved in the app: this module claims no `configKey`. The screen size is not a
 * config key: a runtime plugin provides the `screenSizeProvider` service.
 *
 * ```ts
 * export default defineConfig({
 *   viewports: { p1: { x: 0, y: 0, width: 0.5, height: 1 } },
 * })
 * ```
 */

import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "@gwenjs/renderer-core" },
  // The default storage of saved games is a build feature of this module, on when a module of the
  // build uses `useSave`. Its own entry in `@gwenjs/core` is not read.
  features: [
    {
      name: "saveStorage",
      flag: "__GWEN_SAVE_STORAGE__",
      packages: ["@gwenjs/core"],
      uses: [
        { import: "useSave", from: "@gwenjs/core/store", what: "`useSave`" },
        // The id a plugin imports it from.
        { import: "useSave", from: "#gwen/store", what: "`useSave`" },
      ],
    },
  ],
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
    // Dev builds only: a production build holds nothing of the overlay.
    kit.addPlugin({
      src: "@gwenjs/renderer-core/debug",
      export: "ColliderOverlayPlugin",
      name: "gwen:collider-overlay",
      devOnly: true,
      requires: { services: ["layerManager"] },
    });
  },
});
