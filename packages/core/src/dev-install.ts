/**
 * @file Plugs the dev side (hot swap records, introspection, per-system timing) into the lower
 * layers of `@gwenjs/core`.
 *
 * Each lower layer owns a typed seam (a `dev-seam.ts` file per layer) whose default does nothing. Every entry
 * that can run user code calls {@link installDev} at module top level, before that code runs.
 * It is a call, not a bare side-effect import: the package declares `sideEffects` for
 * `./wasm/**` only, so a consumer bundler drops an import whose binding nothing uses.
 *
 * A production build (`__GWEN_DEV__` false) keeps the seams idle and drops the dev modules.
 *
 * @module
 */

import { installActorDev } from "./hmr/actor-installs.js";
import { installSceneDev } from "./hmr/scene-installs.js";
import { installSystemDev } from "./hmr/system-dev.js";
import { installEngineDev } from "./introspection/engine-dev.js";
import { installTiming } from "./introspection/timing.js";

/** Fill every seam with its dev side. Idempotent. Does nothing when `__GWEN_DEV__` is false. */
export function installDev(): void {
  if (__GWEN_DEV__) {
    installTiming();
    installEngineDev();
    installSystemDev();
    installActorDev();
    installSceneDev();
  }
}
