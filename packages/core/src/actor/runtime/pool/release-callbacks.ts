import type { EntityId } from "../../../engine/engine-api";
import type { ActorDefinition, ActorInstance } from "../types";
import { actorTablesFor } from "../actor-context";
import { uncheckedAt } from "@gwenjs/kit";
import { emitHookFailure } from "../../../hooks/report-rejected-hook.js";
import { emitActorDisable } from "../../../engine/hook-dispatch.js";
import type { PoolHookBus } from "./pool-hook-bus";

import type { ScopeEngine } from "../../../context/scope";

/** The first error of a release, wrapped so that `undefined` can still be thrown. Built only on a throw. */
export interface ReleaseFailure {
  error: unknown;
}

/** The release callbacks of one pool, built once by `defineActorPool()`. */
export function createReleaseCallbacks<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  bus: PoolHookBus,
  actorName: string,
  hookSource: string,
) {
  // The release of a destroyed id whose slot `acquire()` just gave to a new id. The caller asked
  // for the new actor, so this release finishes and never throws: its first error goes on the bus.
  function releaseSuperseded(engine: ScopeEngine, id: EntityId): void {
    const inst = actor._instances.get(id);
    if (!inst) return;

    let failure = runReleaseCallbacks(engine, id, inst);
    if (inst._children && inst._children.size > 0) {
      failure = releaseChildren(engine, id, inst, failure);
    }

    inst._scope.forgetIsolation();
    inst._scope.pause();
    bus.release(id);
    if (failure) emitHookFailure(engine, hookSource, "pool:acquire", failure.error);
  }

  // A release runs onDisable, actor:disable, then onRelease, each callback in its own try, so a
  // throw stops neither the others nor the release. Returns the first error only when one threw;
  // the later ones are logged.
  function runReleaseCallbacks(
    engine: ScopeEngine,
    id: EntityId,
    inst: ActorInstance<PublicAPI>,
  ): ReleaseFailure | undefined {
    let failure: ReleaseFailure | undefined;
    for (let i = 0; i < inst._disable.length; i += 1) {
      try {
        uncheckedAt(inst._disable, i)();
      } catch (error) {
        if (failure) logCallbackError(engine, id, "pool release callback threw", error);
        else failure = { error };
      }
    }
    emitActorDisable(engine, id);
    for (let i = 0; i < inst._release.length; i += 1) {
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
    if (!children) return failure;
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

  return [releaseSuperseded, runReleaseCallbacks, releaseChildren, logCallbackError] as const;
}
