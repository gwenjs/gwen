/** The spawn path of one `defineActor()` definition. */

import type { SpawnPlace } from "@gwenjs/schema";

import { engineContext } from "../../engine/context.js";
import { engineDev } from "../../engine/dev-seam.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { uncheckedAt } from "@gwenjs/kit";
import { afterPendingEntityOps } from "../../engine/engine-entities.js";
import { isChunkLoopOpen } from "../../engine/engine-internals.js";
import type { EntityId } from "../../engine/engine-api";
import { ActorErrorCodes } from "../../errors.generated";
import { GwenActorError } from "../../core/error-classes/actor";
import type { ActorInstance, ActorPlugin } from "./types";
import type { AnyPrefab } from "./define-prefab";
import { spawnPrefabEntity } from "./prefab-init";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { GwenScope } from "../../context/scope.js";
import { runFactoryEnd, runInActor } from "./run-in-actor";
import { endAsked, enterFactory, hasEnded, leaveFactory } from "./end-actor";
import { _actorScopes, _poolOf, _spawningPool, actorTablesFor } from "./actor-context";
import type { ActorBuckets, ActorCore, ActorTeardown } from "./actor-teardown";

import type { ScopeEngine } from "../../context/scope";

/** @internal What the spawn path and the hot swap also read. A hot swap changes `prefab` and `factory`. */
export interface SpawnCore<Props, PublicAPI> extends ActorCore {
  prefab: AnyPrefab;
  factory: ((props: Props) => PublicAPI) | (() => PublicAPI);
  readonly _plugin: ActorPlugin<Props>;
}

/** The spawn functions of one definition (`spawn`, `spawnAt`), built once by `defineActor()`. */
export function createActorSpawn<Props, PublicAPI>(
  core: SpawnCore<Props, PublicAPI>,
  abortSpawn: ActorTeardown<PublicAPI>[0],
  pluginName: string,
  _buckets: ActorBuckets<PublicAPI>,
  _engines: Set<ScopeEngine>,
) {
  function bucketFor(engine: ScopeEngine): Map<EntityId, ActorInstance<PublicAPI>> {
    const existing = _buckets.get(engine);
    if (existing) return existing;
    const created = new Map<EntityId, ActorInstance<PublicAPI>>();
    _buckets.set(engine, created);
    return created;
  }

  function resolveEngine(): ScopeEngine {
    const current = engineContext.tryUse();
    if (current) {
      const real = unwrapEngine(current);
      if (_engines.has(real)) return real;
      if (__GWEN_DEV__) engineDev().refuseSecond(real, core._plugin);
    } else if (_engines.size === 1) {
      for (const only of _engines) return only;
    }
    throw new GwenActorError(
      ActorErrorCodes.PLUGIN_NOT_READY,
      "Spawn was called before the actor plugin was installed.",
      {
        composable: "Actor.spawn",
        hint: __GWEN_DEV__
          ? "Call engine.use(plugin) before spawn(). Inside defineScene(), spawn from onEnter. A system that spawns also needs useActor in the scene factory. Two engines need spawn() inside engine.run() of the engine that installed the actor."
          : undefined,
      },
    );
  }

  /**
   * Register the instance on this engine only: `despawn` and `destroyEntity` find it. `count()`,
   * `get()` and the walks read the bucket, which the caller fills.
   */
  function registerTables(engine: ScopeEngine, instance: ActorInstance<PublicAPI>): void {
    const { entityId } = instance;

    // Per-engine lookup tables for useChildren() cascade.
    // A freshly spawned entity is never owned or pooled on this engine.
    // A caller such as useChildren().add() sets the owner right after spawn returns.
    const tables = actorTablesFor(engine);
    tables.owners.delete(entityId);
    tables.poolRelease.delete(entityId);
    tables.actors.set(entityId, core._plugin as ActorPlugin<unknown>); // boundary: the per-engine tables erase the Props and PublicAPI types
    tables.instances.set(entityId, instance as ActorInstance<unknown>); // boundary: the per-engine tables erase the Props and PublicAPI types
  }

  /**
   * Run the factory with this actor's engine current, even when another engine
   * is already current, then fire the `_factoryEnd` and `_start` callbacks.
   * An actor that ends here stops there: a request made in the factory runs when it returns.
   * A factory or one of these callbacks that throws rolls the spawn back, then the error goes on unchanged.
   */
  function startInstance(
    engine: ScopeEngine,
    instance: ActorInstance<PublicAPI>,
    actorScope: GwenScope,
    props: Props | undefined,
  ): void {
    let api: PublicAPI | undefined;
    const factory = core.factory;
    // Current until the last callback: a self-end finds this engine's actor and children.
    const previousEngine = pushEngine(engine);
    try {
      enterFactory(instance);
      try {
        runInActor({ entityId: instance.entityId, instance, engine }, () => {
          actorScope.run(() => {
            api = (factory as (props?: Props) => PublicAPI)(props); // boundary: spawn passes undefined when Props is void, which the generic factory type cannot express
          });
        });
      } finally {
        leaveFactory();
      }
      instance.api = api;
      instance._pending = false;

      if (endAsked(instance)) core._plugin.despawn(instance.entityId);
      runFactoryEnd(instance);
      for (let i = 0; i < instance._start.length && !hasEnded(instance); i++) {
        uncheckedAt(instance._start, i)();
      }
    } catch (error) {
      // The next callbacks are skipped.
      abortSpawn(engine, instance);
      throw error;
    } finally {
      popEngine(engine, previousEngine);
    }
    instance._start = [];
  }

  // ─── spawn ───────────────────────────────────────────────────────────────

  function spawn(props?: Props): EntityId {
    return spawnAt(props);
  }

  /** `spawn` with the place of `placeActor` / `useChildren().add`. */
  function spawnAt(props: Props | undefined, place?: SpawnPlace): EntityId {
    const pool = _spawningPool.release;
    _spawningPool.release = undefined;
    const engine = resolveEngine();
    const prefab = core.prefab;

    // 1-2. Run the prefab `init`, create the ECS entity, add the prefab components, write the pose.
    //    No instance exists yet: a failure creates nothing.
    const entityId = spawnPrefabEntity(engine, prefab, props, pluginName, place);

    // 3. Build a blank instance.
    const instance: ActorInstance<PublicAPI> = {
      entityId,
      _scope: new ScopedHookable(engine.hooks),
      _start: [],
      _destroy: [],
      _enable: [],
      _disable: [],
      _release: [],
      _reset: [],
      _pending: false,
      api: undefined,
    };
    // Dev only: a hot swap runs the new factory with these props.
    if (__GWEN_DEV__) instance._props = props;

    // 4. Create the actor scope (Phase 4 — GwenScope.current() support).
    // Pass instance._scope as the custom hookable so that hooks registered
    // via useHook() use the same _scope, enabling dormancy via pause/resume.
    const actorScope = new GwenScope(
      engine,
      {
        type: "actor",
        name: pluginName,
        entityId: instance.entityId,
      },
      null,
      instance._scope,
    );
    _actorScopes.set(instance, actorScope);
    if (pool) {
      _poolOf.set(instance, pool);
      instance._asleep = false;
    }

    // 5. Inside an open chunk loop the entity exists only once the loop ends.
    //    Register now so despawn and count() see the actor, run the factory later.
    if (isChunkLoopOpen(engine)) {
      instance._pending = true;
      bucketFor(engine).set(entityId, instance);
      registerTables(engine, instance);
      afterPendingEntityOps(engine, () => {
        // Despawned before the loop ended: no factory, no onStart.
        if (bucketFor(engine).get(entityId) !== instance) return;
        startInstance(engine, instance, actorScope, props);
      });
      return entityId;
    }
    registerTables(engine, instance);
    startInstance(engine, instance, actorScope, props);
    // An actor that ended while it started is never listed.
    if (!hasEnded(instance)) bucketFor(engine).set(entityId, instance);

    return entityId;
  }

  return [spawn, spawnAt] as const;
}
