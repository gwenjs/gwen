/**
 * `gwenLibrary()`: the Vite plugin that compiles a kit or a plugin when its package is published.
 * The build of a game never works on `node_modules`: the package ships its code compiled.
 */

import type { Plugin } from "vite";
import { keepUnread } from "./library-keep.js";
import { optimizerSetup } from "./pipeline/registry.js";
import { createTransformPipeline } from "./pipeline/transform-pipeline.js";
import { libDevGuardPlugin } from "./plugins/lib-dev-guard.js";

/**
 * Not run on published code: moving a column read out of its row loop needs a proof that it is
 * safe there first (gwen#2069, part 2).
 */
const UNPROVEN_UNIT = "gwen:hoist-chunk-columns";

/** A mangled kit is one the units of a game build no longer know: its names stay. */
const keepNames: Plugin = {
  name: "gwen:library",
  config: () => ({ build: { minify: false } }),
};

/**
 * Compiles a package: `plugins: [gwenLibrary()]` in its Vite config, in lib mode, with its imports
 * written (no auto-import). `build.minify` is off.
 *
 * Never publish a package with `gwen()` nor `gwenVitePlugin()`: they are the plugins of a game, and
 * they write `true` or `false` for `__GWEN_DEV__`. The published package would have lost its dev
 * checks, or kept them, for every game. `gwenLibrary()` writes a guard that asks at run time.
 *
 * @example vite.config.ts
 * ```ts
 * export default defineConfig({
 *   plugins: [gwenLibrary()],
 *   build: {
 *     lib: { entry: "src/index.ts", formats: ["es"] },
 *     rollupOptions: { external: /^@gwenjs\// },
 *   },
 * });
 * ```
 */
export function gwenLibrary(): Plugin[] {
  // The units of `gwen()` with the optimizer on.
  const units = optimizerSetup(true).units.filter((unit) => unit.name !== UNPROVEN_UNIT);
  const pipeline = createTransformPipeline({ units: [...units, keepUnread] });
  return [keepNames, pipeline, libDevGuardPlugin()];
}
