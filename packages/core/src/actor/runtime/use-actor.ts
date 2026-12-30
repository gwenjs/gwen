/**
 * These composables are designed to be called inside:
 * - `useActor` / `usePrefab` — inside `engine.run()` or another engine context
 *
 * @example
 * ```typescript
 * // Manage actor instances from a system or scene:
 * const handle = useActor(EnemyActor);
 * const id = handle.spawn({ hp: 100 }, { at: [10, 20] });
 * handle.despawnAll();
 *
 * // Spawn prefab entities without actor behaviour:
 * const { spawn, despawn } = usePrefab(BulletPrefab);
 * const id = spawn({ x: 10, y: 20 });
 * ```
 */

import { engineContext } from "../../engine/context";
import { popEngine, pushEngine, unwrapEngine, useEngine } from "../../engine/engine-local";
import { SCENE_REGISTRAR_KEY } from "./scene-registrar-key";
import { GwenScope } from "../../context/scope.js";
import type { GwenPluginEngine, IGwenScope, SpawnArgs, SpawnPlace } from "@gwenjs/schema";
import { assertScopeOpen, watchScope } from "./handle-scope";
import { assertNotInSceneFactory } from "../../context/scene-factory-mark.js";
import type { ActorDefinition, PrefabDefinition } from "./types";
import { actorDev } from "./dev-seam.js";
import { isAsleep, isPendingSkipped, pendingSafeApi } from "./instance-api";
import { awakeCount, firstAwake } from "./definition-instances";
import type { ComponentDef } from "../../system/runtime/define-system";
import { actorTablesFor } from "./actor-context";
import { isLonePlace, spawnActor, spawnFromHandle } from "./spawn-tuple";
import { spawnPrefabEntity } from "./prefab-init";
import { afterPendingEntityOps } from "../../engine/engine-entities";
import type { EntityId } from "../../engine/engine-api";
import { ActorErrorCodes } from "../../errors.generated";
import { GwenActorError } from "../../core/error-classes/actor";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import { hasKey, isObjectLike } from "../../utils/guards.js";

/** The size at which a handle first sweeps the dead ids out of the set it owns. */
const OWNED_SWEEP_FLOOR = 64;

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Handle returned by {@link useActor}.
 * Provides typed spawn/despawn/query helpers for a given actor type.
 *
 * An actor its pool released sleeps until `acquire()` wakes it, and so does one whose own scope
 * was paused until that scope resumes. `count()`, `get()`, `getAll()`, the iterator and the
 * `PublicAPI` methods skip a sleeping actor. `release()` applies at the end of the frame: until
 * then the actor is awake. An actor of a covered or sleeping scene is not skipped.
 *
 * @template Props - Props accepted by `spawn`.
 * @template PublicAPI - The public API object exposed by each instance.
 */
export interface ActorHandle<Props, PublicAPI> {
  /**
   * Spawn a new instance of the actor.
   *
   * The arguments are the props, then an optional place, written before the factory runs.
   * A lone argument is the place when the prefab has no `init`, the factory takes no parameter and
   * the object holds `SpawnPlace` fields only.
   *
   * @returns The ECS entity ID of the new instance.
   * @throws {GwenActorError} CORE:ACTOR_SPAWN_AFTER_SCOPE_END (`reason` "disposed" or "asleep") when the scope that made the handle was disposed or sleeps. Nothing is created.
   * @throws {GwenError} CORE:INVALID_PARENT when the parent of the place cannot take the entity. No actor is left.
   */
  spawn(...args: SpawnArgs<Props>): EntityId;

  /**
   * Despawn the actor instance with the given entity ID.
   * A child that throws stops neither the other children nor the instance: the first error is
   * rethrown once the despawn is done.
   *
   * @param id - Entity ID returned by `spawn`.
   */
  despawn(id: EntityId): void;

  /**
   * Despawn every live instance of this actor type, the sleeping ones too.
   * A despawn that throws stops none of the others: the first error is rethrown after the last
   * one, the later ones are logged.
   */
  despawnAll(): void;

  /**
   * Returns the number of live instances that are awake.
   *
   * @returns Count of awake actor instances.
   * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is
   *   current and the actor is installed on two or more engines (same rule as
   *   `ActorDefinition._instances`).
   */
  count(): number;

  /**
   * Returns the public API of the **first** awake instance, or `undefined` if
   * no instance is awake.
   *
   * @returns First awake instance's public API, or `undefined`.
   */
  get(): PublicAPI | undefined;

  /**
   * Returns the public APIs of **all** awake instances.
   *
   * While the outermost chunk loop runs the deferred factories, an instance whose
   * factory has not returned is skipped, as on the sync path.
   *
   * @returns Array of public API objects (empty if no instance is awake).
   * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is
   *   current and the actor is installed on two or more engines (same rule as
   *   `ActorDefinition._instances`).
   * @throws {GwenActorError} `CORE:ACTOR_SPAWN_PENDING` while a chunk loop is open
   *   and an instance waits for it to run its factory.
   */
  getAll(): PublicAPI[];

  /**
   * Spawn a new instance only if no live instance exists yet.
   * On subsequent calls, returns the existing instance's entity ID.
   *
   * When `Props` is `void` no argument is needed.
   * When `Props` is a concrete type the props argument is required.
   *
   * @returns The singleton instance's entity ID.
   * @throws {GwenActorError} CORE:ACTOR_SPAWN_AFTER_SCOPE_END (`reason` "disposed" or "asleep") when the scope that made the handle was disposed or sleeps. Nothing is created.
   */
  spawnOnce(...args: Props extends void ? [] : [props: Props]): EntityId;

  /**
   * Allows iterating over all awake instances with `for...of`.
   *
   * Re-evaluated on every iteration — reflects the current set of awake instances
   * at the time of the loop, not at the time the handle was obtained.
   *
   * @returns An iterator over the public APIs of all awake instances.
   * @throws {GwenActorError} `CORE:ACTOR_SPAWN_PENDING` in the same case as `getAll()`.
   *
   * @example
   * ```ts
   * for (const unit of selectedUnits) {
   *   unit.moveTo(targetX, targetY)
   * }
   * ```
   */
  [Symbol.iterator](): IterableIterator<PublicAPI>;
}

/**
 * Handle returned by {@link usePrefab}.
 * Provides `spawn` / `despawn` helpers for a prefab-backed entity without actor behaviour.
 *
 * @template _E - Components of the prefab.
 * @template P - Props of the prefab `init`, `void` when it takes none.
 */
export interface PrefabHandle<_E extends readonly ComponentDef[], P = void> {
  /**
   * Create an entity with the components of the prefab, as an actor spawn does.
   *
   * The `init` gets the props and runs first. Each row is the declared defaults, then what `init`
   * wrote, and `set.at` writes the spawn pose. The scope that made the handle owns the entity and
   * destroys it when it ends. A handle made outside any scope owns nothing.
   *
   * @param args - The props of `init`, then an optional place. A prefab with no `init` takes the
   *   place as its only argument.
   * @returns The new entity's ID.
   * @throws {GwenActorError} CORE:SCENE_SPAWN_IN_FACTORY when a scene factory runs. Spawn from `onEnter`. Nothing is created.
   * @throws {GwenActorError} CORE:ACTOR_SPAWN_AFTER_SCOPE_END (`reason` "disposed" or "asleep") when the scope that made the handle was disposed or sleeps. Nothing is created.
   * @throws {GwenError} CORE:PREFAB_SET_UNKNOWN_COMPONENT when `init` writes a component the prefab does not hold. Nothing is created.
   * @throws {GwenError} CORE:PREFAB_INIT_ASYNC when `init` returns a promise or writes after it returned. Nothing is created.
   * @throws {GwenError} CORE:INVALID_PARENT when the parent of the place cannot take the entity. Nothing is left.
   *
   * @example
   * ```typescript
   * const id = spawn({ x: 99, y: 20 }, { rotation: 0.5 }); // the props of `init`, then the place
   * ```
   */
  spawn(...args: SpawnArgs<P>): EntityId;

  /**
   * Destroy the entity with the given ID.
   *
   * @param id - Entity ID returned by `spawn`.
   */
  despawn(id: EntityId): void;
}

/** @internal Methods on `ActorHandle` that take priority over `PublicAPI` in the Proxy. */
const _HANDLE_OWN_KEYS = new Set<string>([
  "spawn",
  "despawn",
  "despawnAll",
  "count",
  "get",
  "getAll",
  "spawnOnce",
]);

/**
 * The set of the ids a handle made under `scope` owns, or `null` with no scope. In dev it is
 * listed in the actor tables of `engine` until the scope ends.
 */
function ownedSetFor(engine: GwenPluginEngine, scope: IGwenScope | null): Set<EntityId> | null {
  if (scope === null) return null;
  const owned = new Set<EntityId>();
  if (__GWEN_DEV__) {
    const sets = actorTablesFor(engine).ownedSets;
    sets.add(owned);
    scope.onCleanup(() => sets.delete(owned));
  }
  return owned;
}

// ─── useActor ─────────────────────────────────────────────────────────────────

/**
 * Returns a typed handle for spawning and managing instances of the given actor,
 * combined with a Proxy that delegates `PublicAPI` method calls to the first
 * awake instance.
 *
 * An actor a pool released sleeps until `acquire()` wakes it: the handle skips it (see
 * {@link ActorHandle}). `release()` applies at the end of the frame. Each method call, also of a
 * method read earlier, reaches the actor `get()` gives at the time of the call, and throws
 * `CORE:ACTOR_NO_LIVE_INSTANCE` when no actor is awake.
 *
 * The combined type `ActorHandle<Props, PublicAPI> & PublicAPI` allows passing
 * the result directly to a system parameter typed as `PublicAPI`, enabling
 * dependency injection without the `.get()?.method()` indirection.
 *
 * **Priority rule:** `ActorHandle` methods (`spawn`, `despawn`, `despawnAll`,
 * `count`, `get`, `getAll`, `spawnOnce`) take precedence over any `PublicAPI`
 * method with the same name. If a collision exists, rename the `PublicAPI` method.
 *
 * A `PublicAPI` method throws `CORE:ACTOR_SPAWN_PENDING` when the first awake instance
 * waits for an open chunk loop to run its factory. It reads that instance when
 * it is called, so a method read inside the loop reaches the api after the loop.
 * `getAll()` and the iterator skip a waiting instance while the outermost loop runs
 * the deferred factories.
 *
 * Must be called inside an active engine context (e.g. `engine.run()`, a plugin
 * `setup()` callback, or a `defineSystem()` factory).
 *
 * The handle keeps that engine. Every handle method, and every `PublicAPI`
 * method called through the handle, runs on it (lookup and call), even when
 * another engine is current or none is. Exception: `count()` and `getAll()`
 * with no engine current follow the rule of `ActorDefinition._instances`: they
 * throw `GwenContextError` when the actor is installed on two or more engines.
 *
 * @param actorDef - The actor definition produced by `defineActor()`.
 * @returns A Proxy implementing both `ActorHandle<Props, PublicAPI>` and `PublicAPI`.
 *
 * @throws {GwenContextError} If called outside an active engine context.
 *
 * @example
 * ```typescript
 * // In scene factory:
 * const player = useActor(PlayerActor)
 *
 * // Pass to a DI system — typed as PlayerAPI at call site:
 * useSystem(CombatSystem(player))
 *
 * // Direct ActorHandle usage:
 * onEnter(() => player.spawnOnce({ x: 400, y: 530 }))
 * onExit(() => player.despawnAll())
 * ```
 */
export function useActor<Props, PublicAPI>(
  actorDef: ActorDefinition<Props, PublicAPI>,
): ActorHandle<Props, PublicAPI> & (PublicAPI extends void ? unknown : PublicAPI) {
  const engine = useEngine("useActor");
  try {
    const registrar = engine.inject(SCENE_REGISTRAR_KEY);
    registrar.register(actorDef._plugin);
    if (actorDef._plugin._deps) {
      for (const dep of actorDef._plugin._deps) {
        registrar.register(dep);
      }
    }
  } catch {
    // No scene:registrar available (e.g. called in a non-scene context such as a
    // plugin setup or direct engine.run()). This is valid — the actor plugin was
    // already installed externally.
  }

  /** The key of this engine's instances, resolved once: a method call reads it. */
  const self = unwrapEngine(engine);

  // Only a handle made under a scope owns what it spawns: that scope releases it.
  const scope = GwenScope.current();
  const watch = watchScope(scope);
  const owned = ownedSetFor(engine, scope);
  // An actor can leave by another path (`_plugin.despawn`, another handle, a parent cascade) and
  // stay in `owned`. The set is swept of dead ids each time it doubles: it stays within twice the live count.
  let sweepAt = OWNED_SWEEP_FLOOR;
  let _singletonId: EntityId | undefined;
  const _methodCache = new Map<string, (...args: unknown[]) => unknown>();

  /** Every handle call runs on the engine the handle was created on. */
  const onOwnEngine = <T>(fn: () => T): T => engine.run(fn);
  /**
   * `count()` / `getAll()`: with no engine current, read `_instances` first so
   * the same rule applies (throws with two or more installed engines).
   */
  const countOnOwnEngine = <T>(fn: () => T): T => {
    if (!engineContext.tryUse()) void actorDef._instances.size;
    return onOwnEngine(fn);
  };

  /** Remember `id`, after dropping the ids that are no longer alive when the set has doubled. */
  const own = (id: EntityId): void => {
    // An actor that ended while it started is not owned.
    if (owned === null || !actorDef._instances.has(id)) return;
    if (owned.size >= sweepAt) {
      for (const kept of owned) if (!actorDef._instances.has(kept)) owned.delete(kept);
      sweepAt = Math.max(OWNED_SWEEP_FLOOR, owned.size * 2);
    }
    owned.add(id);
  };

  const baseHandle: ActorHandle<Props, PublicAPI> = {
    spawn(a?: unknown, b?: SpawnPlace): EntityId {
      assertNotInSceneFactory("Actor.spawn");
      assertScopeOpen(watch, "Actor.spawn");
      return onOwnEngine(() => {
        const id = spawnFromHandle(engine, actorDef, a, b);
        own(id);
        return id;
      });
    },

    despawn(id: EntityId): void {
      owned?.delete(id);
      if (_singletonId === id) {
        _singletonId = undefined;
        _methodCache.clear();
      }
      onOwnEngine(() => actorDef._plugin.despawn(id));
    },

    despawnAll(): void {
      owned?.clear();
      _singletonId = undefined;
      _methodCache.clear();
      onOwnEngine(() => {
        let failure: { error: unknown } | undefined;
        for (const id of Array.from(actorDef._instances.keys())) {
          try {
            actorDef._plugin.despawn(id);
          } catch (error) {
            if (!failure) failure = { error };
            else {
              engine.logger
                .child(`actor:${actorDef._plugin.name}`)
                .error("despawn threw during despawnAll", {
                  actorName: actorDef._plugin.name,
                  entityId: String(id),
                  error: String(error),
                });
            }
          }
        }
        if (failure) throw failure.error;
      });
    },

    count(): number {
      return countOnOwnEngine(() => awakeCount(actorDef._instances, self));
    },

    get(): PublicAPI | undefined {
      return onOwnEngine(() => firstAwake(actorDef._instances, self)?.api);
    },

    getAll(): PublicAPI[] {
      return countOnOwnEngine(() => {
        const result: PublicAPI[] = [];
        for (const instance of actorDef._instances.values()) {
          if (isAsleep(instance) || isPendingSkipped(instance, engine)) continue;
          result.push(pendingSafeApi(instance, actorDef.__actorName__, "useActor"));
        }
        return result;
      });
    },

    [Symbol.iterator](): IterableIterator<PublicAPI> {
      return baseHandle.getAll().values();
    },

    spawnOnce(props?: Props): EntityId {
      assertNotInSceneFactory("Actor.spawn");
      assertScopeOpen(watch, "Actor.spawn");
      return onOwnEngine(() => {
        if (_singletonId !== undefined && actorDef._instances.has(_singletonId)) {
          return _singletonId;
        }
        _singletonId = spawnActor(actorDef._plugin, props);
        own(_singletonId);
        return _singletonId;
      });
    },
  };

  // Dev only: a hot swap makes the next method call read the new public API.
  if (__GWEN_DEV__) actorDev().trackActorHandle(actorDef, engine, () => _methodCache.clear());

  /** How many of the ids this handle spawned are still alive. */
  const liveOwned = (): number => {
    let live = 0;
    if (owned !== null) for (const id of owned) if (actorDef._instances.has(id)) live++;
    return live;
  };

  /**
   * Despawn the ids this handle spawned that are still alive and forget them. A throw stops
   * nothing: each failure goes on the bus (no target, nothing is isolated) and the loop goes on.
   */
  const releaseOwned = (hook: string): void => {
    if (owned === null || owned.size === 0) return;
    const ids = Array.from(owned);
    owned.clear();
    _singletonId = undefined;
    _methodCache.clear();
    // Not `engine.run`: a faulted engine refuses it, and its actors still end at stop.
    const previous = pushEngine(engine);
    try {
      for (const id of ids) {
        if (!actorDef._instances.has(id)) continue;
        try {
          actorDef._plugin.despawn(id);
        } catch (error) {
          emitHookFailure(engine, `actor:${actorDef._plugin.name}`, hook, error);
        }
      }
    } finally {
      popEngine(engine, previous);
    }
  };

  // A scope releases what its handle spawned when it is disposed. A scene scope lives until its
  // systems are removed, so the leave of the scene releases first, once `onExit` ran.
  if (scope !== null) {
    scope.onCleanup(() => {
      releaseOwned("scope:dispose");
    });
    if (scope.meta.type === "scene") {
      (scope._atLeave ??= []).push(() => {
        if (__GWEN_DEV__ && engine.debug) {
          const n = onOwnEngine(liveOwned);
          if (n > 0) {
            engine.logger.warn(
              `[auto-cleanup] ${n} instance(s) of "${actorDef._plugin.name}" were not despawned ` +
                `before scene exit — cleaned up automatically. ` +
                `Add onExit(() => actor.despawnAll()) to silence this warning.`,
            );
          }
        }
        releaseOwned("scene:leave");
      });
    }
  }

  const noLiveInstance = (): GwenActorError =>
    new GwenActorError(
      ActorErrorCodes.NO_LIVE_INSTANCE,
      `No live instance of "${actorDef.__actorName__}".`,
      {
        composable: "useActor",
        hint: __GWEN_DEV__
          ? "Spawn an instance before calling a public method. Handle methods spawn, despawn, count, get, getAll, despawnAll, and spawnOnce stay available."
          : undefined,
      },
    );

  // Proxy: ActorHandle methods take priority; everything else delegates to PublicAPI.
  const resolve = (prop: string | symbol): unknown => {
    // Priority 1: ActorHandle own methods
    if (typeof prop === "string" && _HANDLE_OWN_KEYS.has(prop)) {
      return hasKey(baseHandle, prop) ? baseHandle[prop] : undefined;
    }

    // Priority 2: PublicAPI property / method delegation
    if (typeof prop === "string") {
      // Check cache first for PublicAPI methods
      const cached = _methodCache.get(prop);
      if (cached) return cached;

      const api = baseHandle.get();
      if (!api) {
        return (...args: unknown[]): unknown => {
          // Read at call time: a factory deferred by an open chunk loop may have run since.
          // Throws while that factory still waits; calls the api once it exists.
          const first = onOwnEngine(() => firstAwake(actorDef._instances, self));
          if (pendingSafeApi(first, actorDef.__actorName__, "useActor")) {
            const method = resolve(prop);
            if (typeof method === "function") return method(...args);
          }
          throw noLiveInstance();
        };
      }
      // A public API that is an object or a function is read in place. A primitive is boxed to read its properties.
      const holder: unknown = isObjectLike(api) ? api : Object(api);
      if (!isObjectLike(holder)) return undefined; // unreachable: Object() always returns an object
      const value: unknown = holder[prop];
      if (typeof value === "function") {
        // The actor and its method are read again at call time: `this` is its API (its box, for a
        // primitive).
        const wrapped = (...args: unknown[]): unknown =>
          onOwnEngine(() => {
            const first = firstAwake(actorDef._instances, self);
            const now: unknown = pendingSafeApi(first, actorDef.__actorName__, "useActor");
            if (!now) throw noLiveInstance();
            const target: unknown = isObjectLike(now) ? now : Object(now);
            return isObjectLike(target) && typeof target[prop] === "function"
              ? target[prop](...args)
              : undefined;
          });
        _methodCache.set(prop, wrapped);
        return wrapped;
      }
      return value;
    }

    // Fallback: symbol or unknown prop
    return hasKey(baseHandle, prop) ? baseHandle[prop] : undefined;
  };
  const handle = new Proxy(baseHandle, {
    get: (_target, prop: string | symbol): unknown => resolve(prop),
  });
  return handle as ActorHandle<Props, PublicAPI> & (PublicAPI extends void ? unknown : PublicAPI); // boundary: the Proxy answers keys of PublicAPI that the ActorHandle type does not declare, so the intersection with PublicAPI holds only at run time
}

// ─── usePrefab ────────────────────────────────────────────────────────────────

/**
 * Returns spawn/despawn helpers for a prefab-backed entity that has no actor
 * behaviour (no factory, no lifecycle composables).
 *
 * Must be called inside an active engine context. A handle made under a scope (a scene, a system,
 * an actor) owns what it spawns: the scope destroys those entities when it ends.
 *
 * @param prefabDef - The prefab definition produced by `definePrefab()`.
 * @returns A {@link PrefabHandle} with `spawn` and `despawn` methods.
 *
 * @throws {GwenContextError} If called outside an active engine context.
 *
 * @example
 * ```typescript
 * // `BulletPrefab` has an `init` that takes `{ x, y }`:
 * const bullet = usePrefab(BulletPrefab);
 * const id = bullet.spawn({ x: player.x, y: player.y });
 * // later:
 * bullet.despawn(id);
 * ```
 */
export function usePrefab<E extends readonly ComponentDef[], P = void>(
  prefabDef: PrefabDefinition<E, P>,
): PrefabHandle<E, P> {
  const engine = useEngine("usePrefab");
  const scope = GwenScope.current();
  const watch = watchScope(scope);
  const owned = ownedSetFor(engine, scope);
  let sweepAt = OWNED_SWEEP_FLOOR;

  /**
   * Drop the dead ids among those held now. A spawn made in a chunk loop is not alive until the
   * loop ends, so the check runs behind the ops queued so far. Outside a loop it runs at once.
   */
  const sweep = (held: Set<EntityId>): void => {
    const ids = Array.from(held);
    sweepAt = ids.length * 2;
    afterPendingEntityOps(engine, () => {
      for (const id of ids) if (!engine.isAlive(id)) held.delete(id);
      sweepAt = Math.max(OWNED_SWEEP_FLOOR, held.size * 2);
    });
  };

  if (owned !== null) {
    scope?.onCleanup(() => {
      // A faulted engine refuses `destroyEntity`: its entities stay.
      if (engine.state === "faulted") return;
      // `destroyEntity` ignores a dead id, and reaches a spawn that still waits for its loop.
      for (const id of Array.from(owned)) engine.destroyEntity(id);
    });
  }

  return {
    spawn(a?: unknown, b?: SpawnPlace): EntityId {
      assertNotInSceneFactory("usePrefab().spawn");
      assertScopeOpen(watch, "usePrefab().spawn");
      const lone = isLonePlace(a, b, prefabDef.init !== undefined);
      const props = lone ? undefined : a;
      const place = lone ? a : b;
      const id = spawnPrefabEntity(engine, prefabDef, props, null, place);
      if (owned !== null) {
        if (owned.size >= sweepAt) sweep(owned);
        owned.add(id);
      }
      return id;
    },

    despawn(id: EntityId): void {
      owned?.delete(id);
      engine.destroyEntity(id);
    },
  };
}
