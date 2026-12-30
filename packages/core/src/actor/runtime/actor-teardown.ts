/** Teardown of the instances of one `defineActor()` definition: despawn, spawn rollback, child cascade. */

import { engineContext } from "../../engine/context.js";
import { asFullEngine, unwrapEngine } from "../../engine/engine-local.js";
import { uncheckedAt } from "@gwenjs/kit";
import type { IGwenLogger } from "@gwenjs/schema";
import type { EntityId } from "../../engine/engine-api";
import type { ActorInstance } from "./types";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { _actorScopes, actorTablesFor } from "./actor-context";
import { tornDown } from "../../context/scope-halt.js";
import { deferEnd, madeTablesOf, startEnding } from "./end-actor";

import type { ScopeEngine } from "../../context/scope";

/** @internal The live instances of one definition, per engine. */
export type ActorBuckets<PublicAPI> = WeakMap<ScopeEngine, Map<EntityId, ActorInstance<PublicAPI>>>;

/** @internal The mutable state of one `defineActor()` definition that its teardown reads. */
export interface ActorCore {
  /** Logger scoped to this actor — set in `setup()`, used for cleanup error reporting. */
  _log: IGwenLogger | null;
}

/** The teardown functions of one definition, built once by `defineActor()`. */
export function createActorTeardown<PublicAPI>(
  core: ActorCore,
  pluginName: string,
  _buckets: ActorBuckets<PublicAPI>,
  _engines: Set<ScopeEngine>,
) {
  /** The instance of `entityId` on `engine`. One that still starts is in the engine tables only. */
  function instanceOn(engine: ScopeEngine, entityId: EntityId): ActorInstance<unknown> | undefined {
    const listed = _buckets.get(engine)?.get(entityId);
    if (listed !== undefined) return listed;
    const tables = madeTablesOf(engine);
    // A plugin name is unique on an engine: it tells the actors of this definition.
    return tables?.actors.get(entityId)?.name === pluginName
      ? tables.instances.get(entityId)
      : undefined;
  }

  /** The current engine when it installed this actor, else the only one that did. */
  function installedEngine(): ScopeEngine | undefined {
    const current = engineContext.tryUse();
    if (current) {
      const real = unwrapEngine(current);
      return _engines.has(real) ? real : undefined;
    }
    if (_engines.size === 1) {
      for (const only of _engines) return only;
    }
    return undefined;
  }

  /**
   * Undo a spawn whose factory or `onStart` threw: same teardown as despawn().
   * A failure here is logged, so the caller still gets the original error.
   */
  function abortSpawn(engine: ScopeEngine, instance: ActorInstance<unknown>): void {
    // Already torn down: the actor despawned itself before it threw.
    if (!_actorScopes.has(instance)) return;
    // Child despawn resolves the current engine, and a deferred start has none.
    const previousEngine = pushEngine(engine);
    try {
      teardown(engine, instance);
    } catch (error) {
      core._log?.error("spawn rollback threw", { error: String(error) });
    } finally {
      popEngine(engine, previousEngine);
    }
  }

  /**
   * Despawn every child of `instance`, each in its own try, so a throw stops neither the other
   * children nor the parent. A pooled child is released, unless its factory is still deferred.
   * Returns the first error only when one threw; the later ones are logged with `message`.
   */
  function despawnChildren(
    engine: ScopeEngine,
    instance: ActorInstance<unknown>,
    message: string,
  ): { error: unknown } | undefined {
    const children = instance._children;
    if (children === undefined) return undefined;
    const childIds = [...children];
    children.clear(); // relinquish ownership before children despawn
    const { actors, owners, poolRelease, instances } = actorTablesFor(engine);
    let failure: { error: unknown } | undefined;
    for (let i = 0; i < childIds.length; i++) {
      const childId = uncheckedAt(childIds, i);
      try {
        const release = poolRelease.get(childId);
        if (release && instances.get(childId)?._pending !== true) {
          // A released child lives on: the next owner must not see this parent as its owner.
          owners.delete(childId);
          release(childId);
        } else actors.get(childId)?.despawn(childId);
      } catch (error) {
        if (failure) logDespawnError(instance, message, error);
        else failure = { error };
      }
    }
    return failure;
  }

  function logDespawnError(
    instance: ActorInstance<unknown>,
    message: string,
    error: unknown,
  ): void {
    core._log?.error(message, {
      actorName: pluginName,
      entityId: String(instance.entityId),
      error: String(error),
    });
  }

  // ─── despawn ─────────────────────────────────────────────────────────────

  function despawn(entityId: EntityId): void {
    const engine = installedEngine();
    if (engine === undefined) return;
    const instance = instanceOn(engine, entityId);
    if (instance !== undefined) teardown(engine, instance);
  }

  /**
   * Despawn an instance: used by despawn() and by a spawn that failed (registered or not).
   * A child or a cleanup that throws still lets the other children, the entity and the tables go,
   * then the first error goes on (children first, then the own cleanup); later ones are logged.
   */
  function teardown(engine: ScopeEngine, instance: ActorInstance<unknown>): void {
    // In its factory an end is a request: the spawn runs it once the factory has returned.
    if (deferEnd(instance)) return;
    // A second end, from its own callbacks or from those of a child, changes nothing.
    if (!startEnding(instance)) return;
    const { entityId } = instance;

    // ── Children cascade ────────────────────────────────────────────────────
    // Cascade to all owned children before removing from registries: a plain child is despawned,
    // a pooled child goes back to its pool.
    let failure =
      instance._children !== undefined && instance._children.size > 0
        ? despawnChildren(engine, instance, "child despawn threw during despawn")
        : undefined;

    // 1. Remove from registries FIRST (re-entrancy guard).
    _buckets.get(engine)?.delete(entityId);
    instance._pending = false;

    // 2. Call onDestroy callbacks. One dropped at the cut of an end pass has none, and no `onCleanup`.
    const { cutting } = actorTablesFor(engine);
    for (let i = 0; !cutting && i < instance._destroy.length; i++) {
      try {
        uncheckedAt(instance._destroy, i)();
      } catch (e) {
        core._log?.error("onDestroy threw during despawn", { error: String(e) });
      }
    }

    // Leave the scope table before any cleanup runs: abortSpawn reads it to skip a second teardown.
    const actorScope = _actorScopes.get(instance);
    _actorScopes.delete(instance);
    try {
      // 3. Dispose the scope — unregisters all engine:update/render/etc handlers. A dispatch in
      // progress still holds them: the stop keeps them from running.
      instance._scope._setStop(2);
      instance._scope.dispose();

      // 4. Dispose the GwenScope (Phase 4). A cleanup that throws stops nothing: the first error is rethrown by dispose.
      if (!cutting) actorScope?.dispose();
    } catch (error) {
      // Logged when a child error came first, else this one is rethrown.
      if (failure) logDespawnError(instance, "cleanup threw during despawn", error);
      else failure = { error };
    } finally {
      // 5. Destroy the ECS entity, even when a cleanup threw. The actor leaves the tables first,
      // or `destroyEntity` would end it again and keep the entity.
      const tables = actorTablesFor(engine);
      tables.actors.delete(entityId);
      tables.instances.delete(entityId);
      // A faulted engine refuses `destroyEntity`: from its stop on, the entity stays.
      if (!tornDown.has(engine) || asFullEngine(engine).state !== "faulted") {
        engine.destroyEntity(entityId);
      }

      // ── Registry cleanup ──────────────────────────────────────────────────
      // Resolve parent link before deleting own entries (ownerId !== entityId — no conflict).
      const ownerId = tables.owners.get(entityId);
      tables.poolRelease.delete(entityId);

      if (ownerId !== undefined) {
        tables.owners.delete(entityId);
        const ownerInstance = tables.instances.get(ownerId);
        ownerInstance?._children?.delete(entityId);
      }
    }
    if (failure) throw failure.error;
  }

  return [abortSpawn, despawnChildren, despawn] as const;
}

/** What `createActorTeardown` builds for one definition: `[abortSpawn, despawnChildren, despawn]`. */
export type ActorTeardown<PublicAPI> = ReturnType<typeof createActorTeardown<PublicAPI>>;
