/**
 * @file Typed error for a rejected scene preload.
 */

import { GwenError, type GwenSceneName } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated.js";

/** The navigator verb that asked for the move whose preload rejected. */
export type ScenePreloadVerb = "replace" | "push" | "back";

/** Fields of a {@link GwenScenePreloadError}: the first scene names no verb. */
export type GwenScenePreloadInit =
  | { scene: GwenSceneName; from: null; cause: unknown }
  | {
      scene: GwenSceneName;
      from: GwenSceneName;
      verb?: ScenePreloadVerb | undefined;
      cause: unknown;
    };

/**
 * Thrown when a `scene:preload` handler rejects.
 *
 * The transition is cancelled. `cause` is that rejection, kept by identity.
 * A navigation names the verb that asked for it (`replace`, `push` or `back`). The first scene does not.
 */
export class GwenScenePreloadError extends GwenError {
  /** Machine-readable code `CORE:SCENE_PRELOAD_FAILED`. */
  override readonly code: typeof CoreErrorCodes.SCENE_PRELOAD_FAILED;

  /** Scene whose preload rejected. */
  readonly scene: GwenSceneName;

  /** Scene being left, or `null` when the first scene could not be activated. */
  readonly from: GwenSceneName | null;

  /**
   * @param init.scene Scene that failed to preload.
   * @param init.from Previous scene, or `null` for the first scene.
   * @param init.verb Navigator verb that asked for the move; ignored for the first scene.
   * @param init.cause Handler rejection, forwarded by identity.
   */
  constructor(init: GwenScenePreloadInit) {
    const scene = init.scene;
    const from = init.from;
    const verb = init.from === null ? undefined : init.verb;
    super(CoreErrorCodes.SCENE_PRELOAD_FAILED, `Preload of scene "${scene}" failed.`, {
      ...(verb !== undefined ? { composable: verb } : {}),
      hint: __GWEN_DEV__
        ? from !== null
          ? "Handle the error inside onPreload or keep the previous scene; the transition was cancelled."
          : "Handle the error inside onPreload of the main scene; the first scene could not be activated."
        : undefined,
      cause: init.cause,
    });
    this.name = "GwenScenePreloadError";
    this.code = CoreErrorCodes.SCENE_PRELOAD_FAILED;
    this.scene = scene;
    this.from = from;
  }
}
