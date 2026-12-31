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
 * `{ sleepHides: false }` is for a look put in something that already hides with its scene, like a
 * slot of an HTML layer: the sleep of the scene no longer counts, so no empty picture shows while
 * the next scene enters. The pool counts at once, also during the sleep. A pause made during the
 * sleep counts at the wake.
 *
 * Known limits: an actor with no component never reads as dormant, so a hot reload in its pool
 * under a modal scene shows it; a `pause()` or a `resume()` made under a modal scene is seen when
 * the modal closes. In dev, an actor that the game resumes while it waits in its pool is shown by a
 * hot reload with no modal scene, until its next release. With `sleepHides: false`, a pause or a
 * resume made while the scene sleeps is seen at the wake: an actor that another scene takes from
 * the pool then, and that pauses in its `onReset`, shows until the wake. A system of a scene gets
 * `false` then `true` at the wake: its scene pauses it while it enters.
 *
 * @param caller The function that the game called: the error names it.
 * @param options `sleepHides` is `true` by default.
 * @throws {GwenContextError} `CORE:OUTSIDE_CLEANUP_CONTEXT` when no scope is current.
 */
export function useOwnerVisibility(
  caller: string,
  show: (shown: boolean) => void,
  options?: { readonly sleepHides?: boolean },
): void {
  const scope = getCurrentScope();
  if (scope === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_CLEANUP_CONTEXT, caller);
  }
  const isActor = scope.meta.type === "actor";
  // First: after the factory of an actor, it is this read that throws, with the name of `caller`.
  const entity = isActor ? useEntityId(caller) : undefined;
  let paused = scope.state === "dormant";
  // True at the start for a hot reload of a pooled actor: its scope is paused, or covered by a modal.
  // A dormant entity says nothing under an `asleep` scope, nor under an `active` one: a look made
  // while the scene wakes finds its entity not woken yet.
  let pooled =
    (scope.state === "dormant" || scope.state === "covered") &&
    entity !== undefined &&
    isEntityDormant(useEngine(caller), entity);
  const sleepHides = options?.sleepHides ?? true;
  let told: boolean | undefined;
  const tell = (): void => {
    const shown = !pooled && !paused && !(sleepHides && scope.state === "asleep");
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
