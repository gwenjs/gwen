import { createHooks } from "hookable";
import type { EntityId } from "../../../engine/engine-api";
import { isChunkLoopOpen, setEntityDormant } from "../../../engine/engine-internals";
import { asFullEngine } from "../../../engine/context";
import { unwrapEngine } from "../../../engine/engine-local";
import type { GwenEngine, GwenPlugin } from "../../../engine/engine-types";
import type { GwenEngineBase } from "@gwenjs/schema";
import { createEntityId, entityGeneration, entityIndex } from "../../../types/entity";
import { componentRegistryFor } from "../../../engine/engine-component-registry";
import { componentStaging } from "../../../engine/chunk-lanes";
import type { WasmBridgeImpl } from "../../../bridge/wasm-bridge";
import { computeSchemaLayout } from "../../../schema.js";
import { stringPoolFor } from "../../../utils/string-pool.js";
import type { ActorDefinition, ActorInstance } from "../types";
import { PoolExhaustedError } from "./errors";
import type { ActorPool, ActorPoolDefinition, PoolHooks, PoolOptions, PoolStats } from "./types";
import { useHook } from "../../../hooks/use-hook";
import { afterPendingEntityOps } from "../../../engine/engine-entities";
import { actorTablesFor } from "../define-actor";
import { uncheckedAt } from "@gwenjs/kit";
import { ownedPluginName } from "../../../internal/unchecked.js";
import { ActorErrorCodes, GwenActorError } from "../../../engine/engine-errors";
import { emitHookFailure, reportRejectedHook } from "../../../hooks/report-rejected-hook.js";
import { emitActorDisable, emitActorEnable } from "../../../engine/hook-dispatch.js";

/**
 * Deferred releases. Two id buffers swap on flush so a release() inside a
 * callback lands in the other buffer and waits for the next flush.
 * Dedup is a per-slot byte and a queue position, allocated once `maxEntities`
 * is known. A recycled generation replaces the queued id in that slot.
 * `onRelease` also runs inside `acquire()` when that replacement happens,
 * not only when `release()` is flushed.
 *
 * @internal
 */
class DeferredReleaseQueue {
  private readonly _bufA: EntityId[];
  private readonly _bufB: EntityId[];
  private _fill: EntityId[];
  private _drain: EntityId[];
  private _fillCount = 0;
  private _flags: Uint8Array | null = null;
  private _pos: Int32Array | null = null;

  constructor(capacity: number) {
    this._bufA = new Array(capacity);
    this._bufB = new Array(capacity);
    this._fill = this._bufA;
    this._drain = this._bufB;
  }

  bind(maxEntities: number): void {
    this._flags = new Uint8Array(maxEntities);
    this._pos = new Int32Array(maxEntities);
    this._pos.fill(-1);
  }

  enqueue(id: EntityId): boolean {
    const flags = this._flags;
    const pos = this._pos;
    if (!flags || !pos) return false;
    const index = entityIndex(id);
    if (index >= flags.length) return false;
    if (flags[index] === 1) {
      const at = pos[index] ?? -1;
      if (at < 0 || at >= this._fillCount) return false;
      const queued = this._fill[at];
      if (queued === id) return false;
      if (queued !== undefined && entityIndex(queued) === index) {
        this._fill[at] = id;
        return true;
      }
      return false;
    }
    flags[index] = 1;
    pos[index] = this._fillCount;
    this._fill[this._fillCount] = id;
    this._fillCount += 1;
    return true;
  }

  cancel(id: EntityId): void {
    const flags = this._flags;
    const pos = this._pos;
    if (!flags || !pos) return;
    const index = entityIndex(id);
    const at = pos[index] ?? -1;
    if (index >= flags.length || flags[index] !== 1 || at < 0 || at >= this._fillCount) return;
    if (this._fill[at] !== id) return;
    this._fill[at] = RELEASE_CANCELLED;
    flags[index] = 0;
    pos[index] = -1;
  }

  /**
   * Swap buffers, clear dedup flags, then call `releaseFn` for each id.
   * A release() from inside `releaseFn` is processed on the next flush.
   * Each id runs in its own `try`: a throw goes to `onFailure` with that id, and the batch drains
   * unless `onFailure` throws.
   */
  flush(
    releaseFn: (id: EntityId) => void,
    onFailure: (error: unknown, id: EntityId) => void,
  ): void {
    if (this._fillCount === 0) return;
    const flags = this._flags;
    const draining = this._fill;
    const count = this._fillCount;
    this._fill = this._drain;
    this._drain = draining;
    this._fillCount = 0;
    if (flags) {
      const pos = this._pos;
      for (let i = 0; i < count; i += 1) {
        const id = uncheckedAt(draining, i);
        if (id === RELEASE_CANCELLED) continue;
        const index = entityIndex(id);
        flags[index] = 0;
        if (pos) pos[index] = -1;
      }
    }
    for (let i = 0; i < count; i += 1) {
      const id = uncheckedAt(draining, i);
      if (id === RELEASE_CANCELLED) continue;
      try {
        releaseFn(id);
      } catch (error) {
        onFailure(error, id);
      }
    }
  }

  reset(): void {
    this._fillCount = 0;
    this._flags?.fill(0);
    this._pos?.fill(-1);
  }
}

/** The first error of a release, wrapped so that `undefined` can still be thrown. Built only on a throw. */
interface ReleaseFailure {
  error: unknown;
}

const RELEASE_CANCELLED = createEntityId(0xffffffff, 0xffffffff);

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

type PoolListener = PoolHooks[keyof PoolHooks];

/**
 * Mirror of the listener list hookable keeps per pool hook, in the same order.
 * The hot path reads `.length` instead of hookable's private `_hooks`.
 */
interface ListenerLists {
  acquire: PoolListener[];
  release: PoolListener[];
  warn: PoolListener[];
  critical: PoolListener[];
  exhausted: PoolListener[];
}

function listOf(lists: ListenerLists, name: keyof PoolHooks): PoolListener[] {
  switch (name) {
    case "pool:acquire":
      return lists.acquire;
    case "pool:release":
      return lists.release;
    case "pool:warn":
      return lists.warn;
    case "pool:critical":
      return lists.critical;
    case "pool:exhausted":
      return lists.exhausted;
  }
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
 * - `onRelease` callbacks fire when `release()` is flushed, and inside
 *   `acquire()` when a new id replaces the id stored in that slot, and when a reuse
 *   whose `onReset` or `onEnable` throws is undone.
 * - A release flushed at the end of the frame whose `onDisable` or `onRelease` throws
 *   still runs the other callbacks, emits `actor:disable`, parks the slot dormant and
 *   available, and fires `pool:release`. The first error goes on the engine error bus
 *   (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<actorName>`, no target), later ones
 *   are logged, and the pool keeps flushing on the next frame.
 * - A child (`useChildren()`) that throws stops neither the other children nor its parent's
 *   release, and its error follows the callback rule. A release that `acquire()` runs when a new
 *   id replaces the id in that slot finishes the same way, emits its first error on the bus (hook
 *   `pool:acquire`), and `acquire()` still returns the new id.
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
export function defineActorPool<Props, PublicAPI>(
  actor: ActorDefinition<Props, PublicAPI>,
  options: PoolOptions,
): ActorPoolDefinition<Props, PublicAPI> {
  const { size, warnThreshold = 0.8, criticalThreshold = 0.95 } = options;
  // Integer cuts. The hot path must not divide into a fresh float.
  const warnAt = Math.ceil(warnThreshold * size);
  const criticalAt = Math.ceil(criticalThreshold * size);
  const actorName = actor.__actorName__;
  const hookSource = `pool:${actorName}`;

  let _engine: GwenEngine | null = null;
  const available: EntityId[] = new Array(size);
  let availableCount = 0;
  const activeIds: EntityId[] = new Array(size);
  let activeCount = 0;
  let activeFlag: Uint8Array | null = null;
  let activeSlot: Int32Array | null = null;
  const pendingRelease = new DeferredReleaseQueue(size);

  let peakActive = 0;
  let acquireCount = 0;
  let destroying = false;
  // Dev only: set at the first warning, reset by teardown. Once per pool and per engine.
  let warnedNoComponent = false;

  const hooks = createHooks<PoolHooks>();
  const listeners: ListenerLists = {
    acquire: [],
    release: [],
    warn: [],
    critical: [],
    exhausted: [],
  };
  // hookable's own unsubscribe, removeHooks and hookOnce all go through
  // `this.removeHook`, so this override sees every single removal once.
  // Like hookable, one removal drops the first matching registration.
  const rawHook = hooks.hook.bind(hooks);
  const rawBeforeEach = hooks.beforeEach.bind(hooks);
  const rawAfterEach = hooks.afterEach.bind(hooks);
  let spyCount = 0;
  hooks.hook = (name, fn, hookOptions) => {
    const off = rawHook(name, fn, hookOptions);
    if (typeof fn === "function") listOf(listeners, name).push(fn);
    return off;
  };
  const rawRemoveHook = hooks.removeHook.bind(hooks);
  hooks.removeHook = (name, fn) => {
    const list = listOf(listeners, name);
    const at = list.indexOf(fn);
    if (at >= 0) list.splice(at, 1);
    rawRemoveHook(name, fn);
  };
  hooks.beforeEach = (fn) => {
    spyCount += 1;
    const off = rawBeforeEach(fn);
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      spyCount -= 1;
      off();
    };
  };
  hooks.afterEach = (fn) => {
    spyCount += 1;
    const off = rawAfterEach(fn);
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      spyCount -= 1;
      off();
    };
  };
  const rawClear = hooks.clearHook.bind(hooks);
  hooks.clearHook = (name) => {
    listOf(listeners, name).length = 0;
    rawClear(name);
  };
  const rawRemoveAll = hooks.removeAllHooks.bind(hooks);
  hooks.removeAllHooks = () => {
    listeners.acquire.length = 0;
    listeners.release.length = 0;
    listeners.warn.length = 0;
    listeners.critical.length = 0;
    listeners.exhausted.length = 0;
    rawRemoveAll();
  };

  // No listener and no before/after spy: callHook would only allocate.
  function callAcquire(id: EntityId, props: unknown): void {
    if (listeners.acquire.length === 0 && spyCount === 0) return;
    reportRejectedHook(
      _engine,
      hookSource,
      "pool:acquire",
      hooks.callHook("pool:acquire", { id, props }),
    );
  }

  function callRelease(id: EntityId): void {
    if (listeners.release.length === 0 && spyCount === 0) return;
    reportRejectedHook(_engine, hookSource, "pool:release", hooks.callHook("pool:release", { id }));
  }

  function callPressure(name: "pool:warn" | "pool:critical", active: number, ratio: number): void {
    if (listOf(listeners, name).length === 0 && spyCount === 0) return;
    reportRejectedHook(_engine, hookSource, name, hooks.callHook(name, { active, size, ratio }));
  }

  function callExhausted(): void {
    if (listeners.exhausted.length === 0 && spyCount === 0) return;
    reportRejectedHook(
      _engine,
      hookSource,
      "pool:exhausted",
      hooks.callHook("pool:exhausted", { size }),
    );
  }

  function isActive(id: EntityId): boolean {
    const flags = activeFlag;
    const slots = activeSlot;
    if (!flags || !slots) return false;
    const index = entityIndex(id);
    if (index >= flags.length || flags[index] !== 1) return false;
    const slot = slots[index] ?? -1;
    return slot >= 0 && slot < activeCount && activeIds[slot] === id;
  }

  // The release of a destroyed id whose slot `acquire()` just gave to a new id. The caller asked
  // for the new actor, so this release finishes and never throws: its first error goes on the bus.
  function releaseSuperseded(engine: GwenEngine, id: EntityId): void {
    const inst = actor._instances.get(id);
    if (!inst) return;

    let failure = runReleaseCallbacks(engine, id, inst);
    if (inst._children && inst._children.size > 0) {
      failure = releaseChildren(engine, id, inst, failure);
    }

    inst._scope.forgetIsolation();
    inst._scope.pause();
    callRelease(id);
    if (failure) emitHookFailure(engine, hookSource, "pool:acquire", failure.error);
  }

  // A reuse whose onReset or onEnable threw: undo it and put the slot back on top of
  // `available`. No actor:disable and no pool:release, since neither enable nor acquire fired.
  // An undo callback that throws is logged, so the caller still gets the original error.
  function rollbackReuse(engine: GwenEngine, id: EntityId, inst: ActorInstance<PublicAPI>): void {
    for (let i = 0; i < inst._disable.length; i += 1) {
      try {
        uncheckedAt(inst._disable, i)();
      } catch (error) {
        logCallbackError(engine, id, "pool reuse rollback threw", error);
      }
    }
    for (let i = 0; i < inst._release.length; i += 1) {
      try {
        uncheckedAt(inst._release, i)();
      } catch (error) {
        logCallbackError(engine, id, "pool reuse rollback threw", error);
      }
    }
    inst._scope.forgetIsolation();
    inst._scope.pause();
    if (setEntityDormant(engine, id, true) || engine.isAlive(id)) {
      available[availableCount] = id;
      availableCount += 1;
    }
  }

  // A release runs onDisable, actor:disable, then onRelease, each callback in its own try, so a
  // throw stops neither the others nor the release. Returns the first error only when one threw;
  // the later ones are logged.
  function runReleaseCallbacks(
    engine: GwenEngine,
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
    engine: GwenEngine,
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
    engine: GwenEngine,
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

  function activate(engine: GwenEngine, id: EntityId): void {
    const flags = activeFlag;
    const slots = activeSlot;
    if (!flags || !slots) return;
    const index = entityIndex(id);
    if (index < flags.length && flags[index] === 1) {
      const slot = slots[index] ?? -1;
      if (slot >= 0 && slot < activeCount) {
        const previous = activeIds[slot];
        if (previous !== undefined && previous !== id) {
          activeIds[slot] = id;
          releaseSuperseded(engine, previous);
        }
      }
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

  function _getEngine(): GwenEngine {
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

  function _checkThresholds(engine: GwenEngine): void {
    if (activeCount < warnAt) return;
    const ratio = activeCount / size;
    const log = engine.logger.child(`pool:${actorName}`);
    if (activeCount >= criticalAt) {
      log.error(`pool at ${Math.round(ratio * 100)}% capacity (${activeCount}/${size})`, {
        active: activeCount,
        size,
        ratio,
      });
      callPressure("pool:critical", activeCount, ratio);
    } else {
      log.warn(`pool at ${Math.round(ratio * 100)}% capacity (${activeCount}/${size})`, {
        active: activeCount,
        size,
        ratio,
      });
      callPressure("pool:warn", activeCount, ratio);
    }
  }

  // Dev only: called from inside `if (__GWEN_DEV__)`, so the minifier drops it in production.
  function warnNoComponent(engine: GwenEngine, id: EntityId): void {
    if (warnedNoComponent) return;
    warnedNoComponent = true;
    engine.logger
      .child(`pool:${actorName}`)
      .warn(
        `[CORE:ACTOR_POOL_NO_COMPONENT] Pool "${actorName}" released entity ${id}, which has no component, so the pool cannot mark it dormant: queries, hooks and the transform readers still see it. Give the prefab at least one component.`,
        { actorName, entityId: id },
      );
  }

  // A nested function in rewriteRows is allocated on every acquire.
  // Bind the bridge, the staging view, and the layouts once.
  let rowReal: GwenEngine | null = null;
  let rowBridge: WasmBridgeImpl | null = null;
  let rowView: DataView | null = null;
  let rowStrings: ReturnType<typeof stringPoolFor> | null = null;
  const rowTypes = new Map<string, number>();
  const rowLayouts = new Map<string, ReturnType<typeof computeSchemaLayout>>();

  function bindRowWriter(engine: GwenEngine): void {
    const real = unwrapEngine(engine);
    const bridge = real.tryInject("wasm:bridge");
    if (!bridge) return;
    rowReal = real;
    rowBridge = bridge;
    rowView = componentStaging(real, () => bridge.componentStagingPtr());
    rowStrings = stringPoolFor(real);
  }

  function rewriteRows(engine: GwenEngine, id: EntityId): void {
    if (rowBridge === null) bindRowWriter(engine);
    const bridge = rowBridge;
    const view = rowView;
    const strings = rowStrings;
    const real = rowReal;
    if (!bridge || !view || !strings || !real) return;
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    const entries = actor._prefab.components;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = uncheckedAt(entries, i);
      const name = entry.def.name;
      let typeId = rowTypes.get(name);
      if (typeId === undefined) {
        typeId = componentRegistryFor(real).getOrRegister(entry.def);
        rowTypes.set(name, typeId);
      }
      if (!bridge.hasComponent(index, generation, typeId)) continue;
      let layout = rowLayouts.get(name);
      if (layout === undefined) {
        layout = computeSchemaLayout(entry.def.schema);
        rowLayouts.set(name, layout);
      }
      const defaults = entry.def.defaults;
      if (defaults) {
        bridge.readComponentStaged(index, generation, typeId);
        layout.patch(view, defaults, strings);
        bridge.writeComponentStaged(index, generation, typeId);
      }
      bridge.readComponentStaged(index, generation, typeId);
      layout.patch(view, entry.defaults, strings);
      bridge.writeComponentStaged(index, generation, typeId);
    }
  }

  // A deferred factory runs when the chunk loop closes: fire `pool:acquire` after it. A factory
  // that throws despawns the actor: free its slot and uncount the acquire. Not inlined in
  // acquire(), where a closure over `engine` would allocate a context on every call.
  function settleDeferredAcquire(engine: GwenEngine, id: EntityId, props: unknown): void {
    afterPendingEntityOps(engine, () => {
      if (actorTablesFor(engine).instances.has(id)) {
        callAcquire(id, props);
        return;
      }
      deactivate(id);
      acquireCount -= 1;
    });
  }

  // A rest parameter allocates an array on every call, including acquire().
  function acquire(props?: Props): EntityId {
    const engine = _getEngine();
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
      try {
        rewriteRows(engine, candidate);
        if (!setEntityDormant(engine, candidate, false) && !engine.isAlive(candidate)) continue;
        // Dev only: a hot swap runs the new factory with the props of the last acquire.
        if (__GWEN_DEV__) inst._props = props;
        inst._scope.resume();
        for (let i = 0; i < inst._reset.length; i += 1) uncheckedAt(inst._reset, i)(props);
        for (let i = 0; i < inst._enable.length; i += 1) uncheckedAt(inst._enable, i)();
        emitActorEnable(engine, candidate);
      } catch (error) {
        // The failed acquire counts nothing and fires no hook: the next acquire retries this slot.
        rollbackReuse(engine, candidate, inst);
        throw error;
      }
      id = candidate;
      break;
    }

    if (id === undefined) {
      if (activeCount < size) {
        const spawnActor = actor._plugin.spawn as (next?: Props) => EntityId; // boundary: ActorPlugin.spawn takes a rest tuple chosen by a conditional type on Props, which a generic call cannot build
        id = spawnActor(props);
        const spawned = id;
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
        callExhausted();
        throw new PoolExhaustedError(actorName, size);
      }
    }

    activate(engine, id);
    acquireCount += 1;
    if (activeCount > peakActive) peakActive = activeCount;
    _checkThresholds(engine);
    if (deferredSpawn) settleDeferredAcquire(engine, id, props);
    else callAcquire(id, props);
    return id;
  }

  function release(id: EntityId): void {
    if (!isActive(id)) return;
    pendingRelease.enqueue(id);
  }

  function _doRelease(id: EntityId): void {
    pendingRelease.cancel(id);
    if (!isActive(id)) return;
    const inst = actor._instances.get(id);
    if (!inst || !_engine) {
      deactivate(id);
      return;
    }

    let failure = runReleaseCallbacks(_engine, id, inst);
    if (inst._children && inst._children.size > 0) {
      failure = releaseChildren(_engine, id, inst, failure);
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
      available[availableCount] = id;
      availableCount += 1;
    }
    callRelease(id);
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

  const plugin: GwenPlugin = {
    name: hookSource,
    requires: { plugins: [ownedPluginName(actor._plugin)] },
    teardown(): void {
      const engine = _engine;
      _engine = null;
      if (engine) {
        const releases = actorTablesFor(engine).poolRelease;
        for (let i = 0; i < activeCount; i += 1) releases.delete(uncheckedAt(activeIds, i));
        for (let i = 0; i < availableCount; i += 1) releases.delete(uncheckedAt(available, i));
      }
      availableCount = 0;
      activeCount = 0;
      peakActive = 0;
      acquireCount = 0;
      warnedNoComponent = false;
      activeFlag?.fill(0);
      activeSlot?.fill(-1);
      pendingRelease.reset();
    },
    setup(engine: GwenEngineBase): void {
      _engine = asFullEngine(engine);
      const maxEntities = _engine.maxEntities;
      activeFlag = new Uint8Array(maxEntities);
      activeSlot = new Int32Array(maxEntities);
      activeSlot.fill(-1);
      pendingRelease.bind(maxEntities);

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
    },
  };

  const handle: ActorPool<Props, PublicAPI> = {
    actorName,
    acquire,
    release,
    destroyAll,
    stats,
    hooks,
    scope: options.scope,
  };
  const definition: ActorPoolDefinition<Props, PublicAPI> = {
    plugin,
    actorName,
    _pool: handle,
  };
  actorPlugins.set(definition, actor._plugin);
  return definition;
}
