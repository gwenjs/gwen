import type { EntityId } from "../../../engine/engine-api";
import type { ActorInstance } from "../types";
import { actorTablesFor } from "../actor-context";
import { uncheckedAt } from "@gwenjs/kit";
import { emitActorDisable } from "../../../engine/hook-dispatch.js";
import { hasEnded } from "../end-actor";

import type { ScopeEngine } from "../../../context/scope";

/** The first error of a release, wrapped so that `undefined` can still be thrown. Built only on a throw. */
export interface ReleaseFailure {
  error: unknown;
}

/** The release callbacks of one pool, built once by `defineActorPool()`. */
export function createReleaseCallbacks<PublicAPI>(actorName: string, hookSource: string) {
  // A release runs onDisable, actor:disable, then onRelease, each callback in its own try, so a
  // throw stops neither the others nor the release. A callback that ends the actor stops the next
  // ones. Returns the first error only when one threw; the later ones are logged.
  function runReleaseCallbacks(
    engine: ScopeEngine,
    id: EntityId,
    inst: ActorInstance<PublicAPI>,
  ): ReleaseFailure | undefined {
    let failure: ReleaseFailure | undefined;
    for (let i = 0; i < inst._disable.length && !hasEnded(inst); i += 1) {
      try {
        uncheckedAt(inst._disable, i)();
      } catch (error) {
        if (failure) logCallbackError(engine, id, "pool release callback threw", error);
        else failure = { error };
      }
    }
    if (!hasEnded(inst)) emitActorDisable(engine, id);
    for (let i = 0; i < inst._release.length && !hasEnded(inst); i += 1) {
      try {
        uncheckedAt(inst._release, i)();
      } catch (error) {
        if (failure) logCallbackError(engine, id, "pool release callback threw", error);
        else failure = { error };
      }
    }
    return failure;
  }

  // Each child in its own try: a pooled child goes back to its pool, a plain one is despawned, so a
  // throw stops neither the other children nor the parent's release. Returns `failure` when set,
  // else the first child error; the later ones are logged.
  function releaseChildren(
    engine: ScopeEngine,
    id: EntityId,
    inst: ActorInstance<PublicAPI>,
    failure: ReleaseFailure | undefined,
  ): ReleaseFailure | undefined {
    const children = inst._children;
    if (!children || children.size === 0) return failure;
    const childIds = [...children];
    children.clear();
    const tables = actorTablesFor(engine);
    for (let i = 0; i < childIds.length; i += 1) {
      const childId = uncheckedAt(childIds, i);
      try {
        const childRelease = tables.poolRelease.get(childId);
        if (childRelease) childRelease(childId);
        else tables.actors.get(childId)?.despawn(childId);
      } catch (error) {
        if (failure) logCallbackError(engine, id, "pool release callback threw", error);
        else failure = { error };
      }
    }
    return failure;
  }

  // A child its pool took back belongs to no parent: the next life of the slot starts free.
  function leaveParent(engine: ScopeEngine, id: EntityId): void {
    const { owners, instances } = actorTablesFor(engine);
    const ownerId = owners.get(id);
    if (ownerId === undefined) return;
    owners.delete(id);
    instances.get(ownerId)?._children?.delete(id);
  }

  function logCallbackError(
    engine: ScopeEngine,
    id: EntityId,
    message: string,
    error: unknown,
  ): void {
    engine.logger.child(hookSource).error(message, {
      actorName,
      entityId: String(id),
      error: String(error),
    });
  }

  return [runReleaseCallbacks, releaseChildren, logCallbackError, leaveParent] as const;
}
