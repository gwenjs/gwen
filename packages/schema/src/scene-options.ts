import type { ScenePreloadEvent } from "./runtime-hooks.js";
import type { SceneGuard, SceneOverlayKind } from "./scene-nav.js";

/**
 * Options of a scene. Core reads these five keys and no other.
 * A satellite adds its own by declaration merging, and reads it from `SceneStackEntry.options`:
 * `declare module "@gwenjs/schema" { interface GwenSceneOptions { freezeCoveredUi?: boolean } }`
 * A key already declared here cannot be redeclared with another type (TS2717).
 */
export interface GwenSceneOptions {
  /** The instance sleeps on `push` and wakes on `back()`. Not with `overlay`. */
  readonly keepAlive?: boolean;
  /** Open the scene over the current one instead of replacing it. */
  readonly overlay?: SceneOverlayKind;
  /** The clock of the scene's update phases. An overlay on a modal defaults to `real`. */
  readonly clock?: "sim" | "real";
  /** Runs before the scene is entered. Every handler of one preload runs in parallel. */
  readonly preload?: (event: ScenePreloadEvent) => void | Promise<void>;
  /** Guard: runs before the scene is entered by `push`, `replace` or `back`. */
  readonly canEnter?: SceneGuard;
}
