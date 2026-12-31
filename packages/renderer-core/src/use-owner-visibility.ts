/**
 * @file useOwnerVisibility: say when what a factory makes is on the screen, for a renderer that
 * draws a look or a text of its own.
 */

import { onDisable, onEnable, useEntityId } from "#gwen/actor";
import { isEntityDormant, useEngine } from "#gwen/core";
import { getCurrentScope, GwenContextError, GwenContextErrorCodes } from "@gwenjs/kit";

/**
 * Call `show` with whether the owner is visible, now and then at each change. The owner is the
 * actor, the system or the scene whose factory calls, and "visible" says nothing of the frame of
 * the camera. Call it in the factory itself.
 *
 * Not visible: while its scene sleeps, while its actor waits in its pool, while the game pauses it.
 * Visible under a modal scene. `show` never gets the same answer twice in a row.
 *
 * Known limits: an actor with no component never reads as dormant, so a hot reload in its pool
 * under a modal scene shows it; a `pause()` or a `resume()` made under a modal scene is seen when
 * the modal closes.
 *
 * @param caller The function that the game called: the error names it.
 * @throws {GwenContextError} `CORE:OUTSIDE_CLEANUP_CONTEXT` when no scope is current.
 */
export function useOwnerVisibility(caller: string, show: (shown: boolean) => void): void {
  const scope = getCurrentScope();
  if (scope === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_CLEANUP_CONTEXT, caller);
  }
  const isActor = scope.meta.type === "actor";
  let paused = scope.state === "dormant";
  // True at the start for a hot reload of a pooled actor. A sleeping scene makes its entities
  // dormant too: such an actor is not in a pool.
  let pooled =
    isActor && scope.state !== "asleep" && isEntityDormant(useEngine(caller), useEntityId(caller));
  let told: boolean | undefined;
  const tell = (): void => {
    const shown = !pooled && !paused && scope.state !== "asleep";
    if (shown === told) return;
    told = shown;
    show(shown);
  };
  tell();
  scope.onStateChange((state) => {
    // `covered` and `asleep` say nothing of a pause.
    if (state === "active" || state === "dormant") paused = state === "dormant";
    tell();
  });
  if (!isActor) return;
  // Under a modal scene the state is `covered`, in the pool or not: only the pool tells.
  onDisable(() => {
    pooled = true;
    tell();
  });
  onEnable(() => {
    pooled = false;
    // The game may have paused it since, in `onReset`.
    paused = scope.state === "dormant";
    tell();
  });
}
