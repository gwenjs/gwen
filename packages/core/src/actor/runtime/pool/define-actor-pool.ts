import type { EntityId } from "../../../engine/engine-api";
import { isChunkLoopOpen, setEntityDormant } from "../../../engine/engine-internals";
import { asFullEngine } from "../../../engine/engine-local";
import type { GwenPlugin } from "../../../engine/engine-types";
import type { GwenEngineBase, SpawnPlace } from "@gwenjs/schema";
import { entityIndex } from "../../../types/entity";
import type { ActorDefinition } from "../types";
import { PoolExhaustedError } from "./errors";
import type { ActorPoolDefinition, PoolOptions, PoolStats } from "./types";
import { bindToEngine, createPoolDefinition, type PoolRuntime } from "./pool-engines";
import { createPoolHookBus } from "./pool-hook-bus";
import { DeferredReleaseQueue } from "./release-queue";
import { createReleaseRequest } from "./release-request";
import { selfReleases } from "./pool-owners";
import { createPoolReuse, undoReuse } from "./pool-reuse";
import { useHook } from "../../../hooks/use-hook";
import { afterPendingEntityOps } from "../../../engine/engine-entities";
import { actorTablesFor } from "../define-actor";
import { _actorScopes } from "../actor-context";
import { hasEnded } from "../end-actor";
import { isLonePlace, takesProps } from "../spawn-tuple";
import { lateFollow } from "../../../context/scope-halt.js";
import { assertNotInSceneFactory } from "../../../context/scene-factory-mark.js";
import { uncheckedAt } from "@gwenjs/kit";
import { ActorErrorCodes } from "../../../errors.generated";
import { GwenActorError } from "../../../core/error-classes/actor";
import { emitHookFailure } from "../../../hooks/report-rejected-hook.js";
import { emitActorEnable } from "../../../engine/hook-dispatch.js";
import { TransformReader2DImpl } from "../../../engine/transform-reader-2d";
import { snapTransformHistory } from "../../../bridge/history-snap";
import { createReleaseCallbacks, type ReleaseFailure } from "./release-callbacks";

import type { ScopeEngine } from "../../../context/scope";

const actorPlugins = new WeakMap<object, GwenPlugin>();

/** Actor plugin stored for `useActorPool()`. Not part of the public pool definition. */
export function actorPluginOf(definition: object): GwenPlugin {
  const plugin = actorPlugins.get(definition);
  if (!plugin) {
    throw new GwenActorError(ActorErrorCodes.PLUGIN_NOT_READY, "The pool has no actor plugin.", {
      composable: "useActorPool",
    });
  }
  return plugin;
}

/**
 * Creates an actor pool for reusing ECS entities instead of destroying and
 * recreating them on each spawn cycle.
 *
 * Entities are allocated lazily on demand up to `options.size`. Once released,
 * a slot becomes dormant and is reused by the next `acquire()` call. After
 * warm-up, that reuse keeps the entity and does not change the component set.
 * It still allocates.
 * Releases are deferred to the end of the current frame.
 *
 * Install the actor plugin, then the pool plugin:
 * ```ts
 * await engine.use(Actor.plugin)
 * await engine.use(EnemyPool.plugin)
 * ```
 * `EnemyPool.plugin` requires the actor plugin: without it, `engine.use()` rejects
 * `CORE:PLUGIN_DEPENDENCY_MISSING`.
 *
 * @param actor - The actor definition to pool (result of `defineActor()`).
 * @param options - Pool configuration.
 * @returns A pool definition with no `acquire()`. `useActorPool(EnemyPool)` returns the
 *   handle that acquires and releases.
 *
 * ### Dormancy behaviour
 *
 * A released actor is marked **dormant** until re-acquired. Dormancy is a slot
 * flag, not a component. While dormant:
 *
 * - {@link useHook} handlers are **silently skipped**.
 * - ECS queries skip the entity. The component set is unchanged.
 * - `onRelease` callbacks fire when `release()` is flushed, and when a reuse
 *   whose `onReset` or `onEnable` throws is undone.
 * - `destroyEntity` or `despawn` runs `onDestroy`, not `onRelease`, and frees the slot. From a pool
 *   callback of the actor, the next ones do not run; from a reuse, `acquire()` returns the dead id.
 * - A reuse runs the prefab `init` with the props of this `acquire()`, resets the rows, patches
 *   them and moves the node to `set.at` or `set.at3d` under the place of this `acquire()`, all
 *   before `onReset`. With no `set.at`, no `set.at3d` and no `at` or `rotation` in the place, the
 *   2D node goes back to the origin, unrotated. The 3D node does too, at its 3D scale, unless
 *   `set.at3d`, or an `at` of three numbers on an actor with no prefab, places it. A pose set by
 *   the factory does not come back. An `init` that throws is rethrown: the slot stays as it was and no callback runs. The same
 *   holds when `init` writes a component a previous life removed:
 *   `CORE:PREFAB_SET_UNKNOWN_COMPONENT`.
 * - A reuse also puts the 2D local scale back to `1,1`, or to the scale of the place, so a scale
 *   set in the factory must be set again in `onReset`. `onReset` reads the new world pose.
 * - A parent given by a place lasts one life: the next reuse detaches the slot, also from a parent
 *   set over it. It replaces the factory parent for good, since the factory does not run again. A
 *   slot with no place parent in its last life keeps the parent it has.
 * - A release flushed at the end of the frame whose `onDisable` or `onRelease` throws
 *   still runs the other callbacks, emits `actor:disable`, parks the slot dormant and
 *   available, and fires `pool:release`. The first error goes on the engine error bus
 *   (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<actorName>`, no target), later ones
 *   are logged, and the pool keeps flushing on the next frame.
 * - A child (`useChildren()`) that throws stops neither the other children nor its parent's
 *   release, and its error follows the callback rule.
 * - `destroyAll()` flushes every pending release and tries to despawn every slot, each in its
 *   own `try`, always resets the counters, then rethrows the first error; later ones are logged.
 *   When the pool calls it on `engine:stop` (`scope: "global"`) or on scene leave (no `scope`),
 *   the error goes on the engine error bus with no target instead.
 * - `onReset` callbacks fire when the slot is re-acquired with `acquire()`.
 *   A reuse whose `onReset` or `onEnable` throws runs `onDisable` then `onRelease`,
 *   puts the slot back dormant and rethrows the original error.
 * - `isEntityDormant(engine, id)` reads the flag. A pooled actor needs at least
 *   one component for the pool to mark it dormant.
 */
/* @__NO_SIDE_EFFECTS__ */
export function defineActorPool<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  options: PoolOptions,
): ActorPoolDefinition<Props, PublicAPI> {
  const definition = createPoolDefinition(actor, options, createPoolRuntime);
  actorPlugins.set(definition, actor._plugin);
  return definition;
}

/** One pool runtime: the slots, counters, row writer and hooks of one engine. @internal */
export function createPoolRuntime<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  options: PoolOptions,
): PoolRuntime<Props, PublicAPI> {
  const { size, warnThreshold = 0.8, criticalThreshold = 0.95 } = options;
  // Integer cuts. The hot path must not divide into a fresh float.
  const warnAt = Math.ceil(warnThreshold * size);
  const criticalAt = Math.ceil(criticalThreshold * size);
  const actorName = actor.__actorName__;
  const hookSource = `pool:${actorName}`;

  let _engine: ScopeEngine | null = null;
  // The engine's `transform:2d` reader: a release marks the actor dormant there, an acquire awake.
  let _reader: TransformReader2DImpl | undefined;
  const markDormant = (id: EntityId, dormant: boolean): void => {
    const flags = _reader?.dormant;
    if (flags) flags[entityIndex(id)] = dormant ? 1 : 0;
  };
  const available: EntityId[] = new Array(size);
  let availableCount = 0;
  const activeIds: EntityId[] = new Array(size);
  let activeCount = 0;
  let activeFlag: Uint8Array | null = null;
  let activeSlot: Int32Array | null = null;
  // The `poolLives` of the engine, shared by all its pools.
  let lives: Uint32Array | null = null;
  const pendingRelease = new DeferredReleaseQueue(size);
  const bus = createPoolHookBus(hookSource, size, () => _engine);
  const reuse = createPoolReuse(actor, actorName);
  const [runReleaseCallbacks, releaseChildren, logCallbackError, leaveParent] =
    createReleaseCallbacks<PublicAPI>(actorName, hookSource);

  let peakActive = 0;
  let acquireCount = 0;
  let destroying = false;
  // Dev only: set at the first warning, reset by teardown. Once per pool and per engine.
  let warnedNoComponent = false;

  function isActive(id: EntityId): boolean {
    const flags = activeFlag;
    const slots = activeSlot;
    if (!flags || !slots) return false;
    const index = entityIndex(id);
    if (index >= flags.length || flags[index] !== 1) return false;
    const slot = slots[index] ?? -1;
    return slot >= 0 && slot < activeCount && activeIds[slot] === id;
  }

  function activate(id: EntityId): void {
    const flags = activeFlag;
    const slots = activeSlot;
    if (!flags || !slots) return;
    const index = entityIndex(id);
    if (index < flags.length && flags[index] === 1) {
      const slot = slots[index] ?? -1;
      // A dead id still in the slot is overwritten: a chunk loop destroyed its actor, and the new
      // entity takes that index before `entity:destroy` frees the slot.
      if (slot >= 0 && slot < activeCount) activeIds[slot] = id;
      return;
    }
    flags[index] = 1;
    slots[index] = activeCount;
    activeIds[activeCount] = id;
    activeCount += 1;
  }

  function deactivate(id: EntityId): void {
    const flags = activeFlag;
    const slots = activeSlot;
    if (!flags || !slots) return;
    const index = entityIndex(id);
    if (index >= flags.length || flags[index] !== 1) return;
    const slot = slots[index] ?? -1;
    if (slot < 0 || slot >= activeCount || activeIds[slot] !== id) return;
    const last = activeCount - 1;
    const moved = activeIds[last];
    if (moved !== undefined && last !== slot) {
      activeIds[slot] = moved;
      slots[entityIndex(moved)] = slot;
    }
    activeCount = last;
    flags[index] = 0;
    slots[index] = -1;
  }

  function _getEngine(): ScopeEngine {
    if (!_engine) {
      throw new GwenActorError(
        ActorErrorCodes.PLUGIN_NOT_READY,
        "acquire() or release() was called before the pool plugin was installed.",
        {
          composable: "pool.acquire",
          hint: __GWEN_DEV__
            ? "await engine.use(Pool.plugin) after engine.use(Actor.plugin)."
            : undefined,
        },
      );
    }
    return _engine;
  }

  function _checkThresholds(engine: ScopeEngine): void {
    if (activeCount < warnAt) return;
    const ratio = activeCount / size;
    const log = engine.logger.child(`pool:${actorName}`);
    if (activeCount >= criticalAt) {
      log.error(`pool at ${Math.round(ratio * 100)}% capacity (${activeCount}/${size})`, {
        active: activeCount,
        size,
        ratio,
      });
      bus.pressure("pool:critical", activeCount, ratio);
    } else {
      log.warn(`pool at ${Math.round(ratio * 100)}% capacity (${activeCount}/${size})`, {
        active: activeCount,
        size,
        ratio,
      });
      bus.pressure("pool:warn", activeCount, ratio);
    }
  }

  // Dev only: called from inside `if (__GWEN_DEV__)`, so the minifier drops it in production.
  function warnNoComponent(engine: ScopeEngine, id: EntityId): void {
    if (warnedNoComponent) return;
    warnedNoComponent = true;
    engine.logger
      .child(`pool:${actorName}`)
      .warn(
        `[CORE:ACTOR_POOL_NO_COMPONENT] Pool "${actorName}" released entity ${id}, which has no component, so the pool cannot mark it dormant: queries, hooks and the transform readers still see it. Give the prefab at least one component.`,
        { actorName, entityId: id },
      );
  }

  // A deferred factory runs when the chunk loop closes: fire `pool:acquire` after it. A factory
  // that throws despawns the actor: free its slot and uncount the acquire. Not inlined in
  // acquire(), where a closure over `engine` would allocate a context on every call.
  function settleDeferredAcquire(engine: ScopeEngine, id: EntityId, props: unknown): void {
    afterPendingEntityOps(engine, () => {
      if (actorTablesFor(engine).instances.has(id)) {
        bus.acquire(id, props);
        return;
      }
      deactivate(id);
      acquireCount -= 1;
    });
  }

  // A rest parameter allocates an array on every call, including acquire().
  function acquire(a?: unknown, b?: SpawnPlace): EntityId {
    assertNotInSceneFactory("ActorPool.acquire");
    const engine = _getEngine();
    const lone = isLonePlace(a, b, takesProps(actor));
    const props = lone ? undefined : a;
    const place = lone ? a : b;
    let id: EntityId | undefined;
    let deferredSpawn = false;

    while (availableCount > 0) {
      availableCount -= 1;
      const candidate = uncheckedAt(available, availableCount);
      // A dead id is dropped. Reuse patches the existing row and does not
      // add a component that the previous life removed.
      if (!setEntityDormant(engine, candidate, true) && !engine.isAlive(candidate)) continue;
      const inst = actor._instances.get(candidate);
      if (!inst) continue;
      let run: ReturnType<typeof reuse.init> | undefined;
      try {
        run = reuse.init(engine, candidate, props, place);
        if (!reuse.write(engine, candidate, run, place)) continue;
        // Dev only: a hot swap runs the new factory with the props of the last acquire.
        if (__GWEN_DEV__) inst._props = props;
        inst._scope.resume();
        // The actor follows the scene that acquires it now: its owner, level, clock and tracking change.
        lateFollow.adopt?.(_actorScopes.get(inst));
        for (let i = 0; i < inst._reset.length && !hasEnded(inst); i += 1) {
          uncheckedAt(inst._reset, i)(props);
        }
        for (let i = 0; i < inst._enable.length && !hasEnded(inst); i += 1) {
          uncheckedAt(inst._enable, i)();
        }
        if (!hasEnded(inst)) {
          // `onReset` may have moved the node: no render reads the previous life from here on.
          snapTransformHistory(engine.tryInject("wasm:bridge"), entityIndex(candidate));
          markDormant(candidate, false);
          emitActorEnable(engine, candidate);
        }
      } catch (error) {
        // No run when `init` threw or wrote a lost component: nothing was written, nothing to undo.
        if (run !== undefined) {
          reuse.cancel(candidate);
          undoReuse(engine, candidate, inst, logCallbackError);
          // The failed life ends here, with the release it asked.
          pendingRelease.cancel(candidate);
        }
        // An ended actor leaves no slot, also while an open chunk loop keeps its entity alive.
        if (hasEnded(inst)) throw error;
        // The failed acquire counts nothing and fires no hook: the next acquire retries this slot.
        if (setEntityDormant(engine, candidate, true) || engine.isAlive(candidate)) {
          available[availableCount] = candidate;
          availableCount += 1;
        }
        throw error;
      }
      // Its own callbacks ended it: the dead id comes back, never active, counted or announced.
      if (hasEnded(inst)) return candidate;
      id = candidate;
      break;
    }

    if (id === undefined) {
      if (activeCount < size) {
        id = slots.spawn(engine, actor, a, b);
        const spawned = id;
        // One that ended while it started holds no slot: the dead id comes back, never announced.
        if (!actor._instances.has(spawned)) return spawned;
        reuse.spawned(spawned, place?.parent !== undefined);
        actorTablesFor(engine).poolRelease.set(spawned, (childId: EntityId) => {
          // During destroyAll a release would move an active id mid-walk,
          // so the child is despawned.
          if (destroying) actor._plugin.despawn(childId);
          else if (isActive(childId)) _doRelease(childId);
        });
        deferredSpawn = isChunkLoopOpen(engine);
      } else {
        const log = engine.logger.child(`pool:${actorName}`);
        log.error(`pool exhausted — all ${size} slots are active`, { actorName, size });
        bus.exhausted();
        throw new PoolExhaustedError(actorName, size);
      }
    }

    activate(id);
    acquireCount += 1;
    if (activeCount > peakActive) peakActive = activeCount;
    _checkThresholds(engine);
    if (deferredSpawn) settleDeferredAcquire(engine, id, props);
    else bus.acquire(id, props);
    return id;
  }

  const { release, ...slots } = createReleaseRequest(pendingRelease, isActive, () => _engine);

  function _doRelease(id: EntityId): void {
    pendingRelease.cancel(id);
    if (!isActive(id)) return;
    const inst = actor._instances.get(id);
    if (!inst || !_engine) {
      deactivate(id);
      return;
    }

    let failure = runReleaseCallbacks(_engine, id, inst);
    failure = releaseChildren(_engine, id, inst, failure);
    // The life ends: a release its callbacks asked does not reach the next one.
    pendingRelease.cancel(id);
    // An ended actor is not released: its teardown destroys the entity, which frees the slot.
    if (hasEnded(inst)) {
      if (failure) throw failure.error;
      return;
    }

    inst._scope.forgetIsolation();
    inst._scope.pause();

    // A live entity with no component row cannot be marked dormant. A dead one is not warned.
    const dormant = setEntityDormant(_engine, id, true);
    const stillAlive = dormant || _engine.isAlive(id);
    if (__GWEN_DEV__) {
      if (!dormant && stillAlive) warnNoComponent(_engine, id);
    }
    deactivate(id);
    if (stillAlive) {
      markDormant(id, true);
      // The life ends before an `acquire()`, also one from a `pool:release` listener, takes the slot.
      const index = entityIndex(id);
      if (lives) lives[index] = (lives[index] ?? 0) + 1;
      available[availableCount] = id;
      availableCount += 1;
    }
    // Before `pool:release`, whose listener may adopt the next life.
    leaveParent(_engine, id);
    bus.release(id);
    if (failure) throw failure.error;
  }

  // The afterTick flush has no caller to throw to: one bus event per failing id, with no target,
  // so the pool plugin is not isolated and flushes again on the next frame.
  function reportReleaseFailure(error: unknown): void {
    if (_engine) emitHookFailure(_engine, hookSource, "engine:afterTick", error);
  }

  // Each pending release and each despawn runs in its own try, and the counters are always reset:
  // a throw leaves no slot alive or counted. The first error is rethrown after the work.
  function destroyAll(): void {
    let failure: ReleaseFailure | undefined;
    pendingRelease.flush(_doRelease, (error, id) => {
      if (!failure) failure = { error };
      else if (_engine) logCallbackError(_engine, id, "pool release callback threw", error);
    });
    destroying = true;
    for (let i = 0; i < availableCount; i += 1) {
      failure = despawnSlot(uncheckedAt(available, i), true, failure);
    }
    availableCount = 0;
    for (let i = 0; i < activeCount; i += 1) {
      failure = despawnSlot(uncheckedAt(activeIds, i), false, failure);
    }
    destroying = false;
    activeCount = 0;
    activeFlag?.fill(0);
    activeSlot?.fill(-1);
    pendingRelease.reset();
    if (failure) throw failure.error;
  }

  // One despawn of `destroyAll`. A dormant slot resumes its scope first. Returns `failure` when set,
  // else the error of this despawn; a later error is logged.
  function despawnSlot(
    id: EntityId,
    dormant: boolean,
    failure: ReleaseFailure | undefined,
  ): ReleaseFailure | undefined {
    try {
      if (dormant) actor._instances.get(id)?._scope.resume();
      actor._plugin.despawn(id);
    } catch (error) {
      if (!failure) return { error };
      if (_engine) logCallbackError(_engine, id, "pool destroy callback threw", error);
    }
    return failure;
  }

  function stats(): PoolStats {
    return {
      size,
      active: activeCount,
      available: availableCount,
      peakActive,
      acquireCount,
    };
  }

  function teardown(): void {
    const engine = _engine;
    _engine = null;
    if (engine) {
      const releases = actorTablesFor(engine).poolRelease;
      for (let i = 0; i < activeCount; i += 1) releases.delete(uncheckedAt(activeIds, i));
      for (let i = 0; i < availableCount; i += 1) {
        markDormant(uncheckedAt(available, i), false);
        releases.delete(uncheckedAt(available, i));
      }
    }
    _reader = undefined;
    availableCount = 0;
    activeCount = 0;
    peakActive = 0;
    acquireCount = 0;
    warnedNoComponent = false;
    activeFlag?.fill(0);
    activeSlot?.fill(-1);
    slots.remove(engine, logCallbackError);
  }

  function setup(engine: GwenEngineBase): void {
    _engine = asFullEngine(engine);
    const maxEntities = _engine.maxEntities;
    const reader = engine.tryInject("transform:2d");
    _reader = reader instanceof TransformReader2DImpl ? reader : undefined;
    if (_reader) _reader.dormant ??= new Uint8Array(maxEntities);
    // A dormant actor destroyed by anything else frees its slot: the flag goes with it. So does an
    // active actor despawned or destroyed by anything else. `destroyAll` resets its own counters.
    useHook("entity:destroy", (id) => {
      markDormant(id, false);
      if (destroying || !isActive(id) || actor._instances.has(id)) return;
      pendingRelease.cancel(id);
      deactivate(id);
      if (_engine) actorTablesFor(_engine).poolRelease.delete(id);
    });
    activeFlag = new Uint8Array(maxEntities);
    activeSlot = new Int32Array(maxEntities);
    activeSlot.fill(-1);
    selfReleases.set(handle, slots.install(maxEntities));
    lives = actorTablesFor(_engine).poolLives ??= new Uint32Array(maxEntities);

    useHook("engine:afterTick", () => {
      pendingRelease.flush(_doRelease, reportReleaseFailure);
    });

    if (options.scope === "global") {
      // A guarded hook would isolate this plugin: the error goes on the bus with no target.
      useHook("engine:stop", () => {
        try {
          destroyAll();
        } catch (error) {
          if (_engine) emitHookFailure(_engine, hookSource, "engine:stop", error);
        }
      });
    }

    if (options.scope && typeof options.scope === "object") {
      const scope = options.scope;
      scope.onMount(handle);
      useHook("engine:stop", () => {
        scope.onUnmount(handle);
      });
    }
  }

  const handle = bindToEngine(
    { actorName, acquire, release, destroyAll, stats, hooks: bus.hooks, scope: options.scope },
    () => _engine,
  );

  return { handle, setup, teardown };
}
