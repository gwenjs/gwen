/** The spawn path of one `defineActor()` definition. */

import { engineContext } from "../../engine/context.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { uncheckedAt } from "@gwenjs/kit";
import { queuePrefabInstantiate } from "../../engine/hook-dispatch.js";
import { afterPendingEntityOps } from "../../engine/engine-entities.js";
import { isChunkLoopOpen } from "../../engine/engine-internals.js";
import type { EntityId } from "../../engine/engine-api";
import type { ComponentDef } from "../../system/runtime/define-system";
import { ActorErrorCodes } from "../../errors.generated";
import { GwenActorError } from "../../core/error-classes/actor";
import type { ActorInstance, ActorPlugin, PrefabDefinition } from "./types";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { GwenScope } from "../../context/scope.js";
import { runInActor } from "./run-in-actor";
import { _actorScopes, actorTablesFor } from "./actor-context";
import type { ActorBuckets, ActorCore, ActorTeardown } from "./actor-teardown";

import type { ScopeEngine } from "../../context/scope";

/** @internal What the spawn path and the hot swap also read. A hot swap changes `prefab` and `factory`. */
export interface SpawnCore<Props, PublicAPI> extends ActorCore {
  prefab: PrefabDefinition<readonly ComponentDef[]>;
  factory: ((props: Props) => PublicAPI) | (() => PublicAPI);
  readonly _plugin: ActorPlugin<Props>;
}

/** The spawn function of one definition, built once by `defineActor()`. */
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

  /** Register the instance on this engine only. */
  function registerInstance(engine: ScopeEngine, instance: ActorInstance<PublicAPI>): void {
    const { entityId } = instance;
    bucketFor(engine).set(entityId, instance);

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
   * is already current, then fire the `_start` callbacks.
   * A factory or an `onStart` that throws rolls the spawn back, then the error goes on unchanged.
   */
  function startInstance(
    engine: ScopeEngine,
    instance: ActorInstance<PublicAPI>,
    actorScope: GwenScope,
    props: Props | undefined,
  ): void {
    let api: PublicAPI | undefined;
    const factory = core.factory;
    const previousEngine = pushEngine(engine);
    try {
      runInActor({ entityId: instance.entityId, instance, engine }, () => {
        actorScope.run(() => {
          api = (factory as (props?: Props) => PublicAPI)(props); // boundary: spawn passes undefined when Props is void, which the generic factory type cannot express
        });
      });
    } catch (error) {
      abortSpawn(engine, instance);
      throw error;
    } finally {
      popEngine(engine, previousEngine);
    }

    instance.api = api;
    instance._pending = false;

    try {
      for (let i = 0; i < instance._start.length; i++) {
        uncheckedAt(instance._start, i)();
      }
    } catch (error) {
      // The next onStart callbacks are skipped.
      abortSpawn(engine, instance);
      throw error;
    }
    instance._start = [];
  }

  // ─── spawn ───────────────────────────────────────────────────────────────

  function spawn(props?: Props): EntityId {
    const engine = resolveEngine();
    const prefab = core.prefab;

    // 1. Create the ECS entity.
    const entityId = engine.createEntity();

    // 2. Add prefab components with their declared defaults.
    //    No instance exists yet: a failure only destroys the entity.
    try {
      for (let i = 0; i < prefab.components.length; i++) {
        const entry = uncheckedAt(prefab.components, i);
        engine.addComponent(entityId, entry.def, entry.defaults);
      }
    } catch (error) {
      engine.destroyEntity(entityId);
      throw error;
    }

    queuePrefabInstantiate(engine, entityId, prefab.extensions);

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

    // 5. Inside an open chunk loop the entity exists only once the loop ends.
    //    Register now so despawn and count() see the actor, run the factory later.
    if (isChunkLoopOpen(engine)) {
      instance._pending = true;
      registerInstance(engine, instance);
      afterPendingEntityOps(engine, () => {
        // Despawned before the loop ended: no factory, no onStart.
        if (bucketFor(engine).get(entityId) !== instance) return;
        startInstance(engine, instance, actorScope, props);
      });
      return entityId;
    }
    startInstance(engine, instance, actorScope, props);
    registerInstance(engine, instance);

    return entityId;
  }

  return spawn;
}
