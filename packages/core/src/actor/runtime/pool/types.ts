import type { Hookable } from "hookable";
import type { EntityId } from "../../../engine/engine-api";
import type { GwenPlugin } from "../../../engine/engine-types";
import type { SpawnArgs } from "@gwenjs/schema";

/**
 * Options accepted by `defineActorPool()`.
 */
export interface PoolOptions {
  /**
   * Maximum number of entity slots in the pool.
   * Once this limit is reached and all slots are active, `acquire()` throws
   * a `PoolExhaustedError`.
   */
  size: number;

  /**
   * Fraction of pool capacity that triggers a `warn` log.
   * @default 0.8
   */
  warnThreshold?: number;

  /**
   * Fraction of pool capacity that triggers an `error` log.
   * @default 0.95
   */
  criticalThreshold?: number;

  /**
   * Pool lifecycle scope.
   *
   * - `'global'` — pool survives scene transitions; `destroyAll()` is called
   *   automatically on `engine:stop`.
   * - `CustomScope` — caller provides mount/unmount hooks; the pool survives
   *   scene transitions too.
   *
   * With no scope, the scopes that ask for the pool with `useActorPool()` own it: its actors end
   * with the level that is left, also when the next level asks for the same pool.
   *
   * @default undefined — the pool follows its owners
   */
  scope?: "global" | CustomScope;
}

/**
 * User-supplied lifecycle hooks for a custom pool scope.
 */
export interface CustomScope {
  /** Called once when the pool plugin is installed via `engine.use(Pool.plugin)`. */
  onMount: (pool: ActorPool<unknown, unknown>) => void;
  /** Called when the engine stops or the scope is torn down. */
  onUnmount: (pool: ActorPool<unknown, unknown>) => void;
}

/**
 * Observable events emitted by an `ActorPool`.
 */
export interface PoolHooks {
  /** Fired just before the acquired slot is returned to the caller. A first acquire inside an open chunk loop fires it when the loop ends, after the factory ran, and never for an actor whose factory throws. Never fires for a reuse whose `onReset` or `onEnable` throws. */
  "pool:acquire": (payload: { id: EntityId; props: unknown }) => void;
  /** Fired just after a slot is marked dormant by `release()`, also when an `onDisable` or `onRelease` callback of that release threw. Never fires for a reuse whose `onReset` or `onEnable` throws. */
  "pool:release": (payload: { id: EntityId }) => void;
  /** Fired when active slots exceed `warnThreshold`. */
  "pool:warn": (payload: { active: number; size: number; ratio: number }) => void;
  /** Fired when active slots exceed `criticalThreshold`. */
  "pool:critical": (payload: { active: number; size: number; ratio: number }) => void;
  /** Fired when the pool is exhausted, immediately before the throw. */
  "pool:exhausted": (payload: { size: number }) => void;
}

/**
 * Snapshot of current pool metrics.
 */
export interface PoolStats {
  /** Maximum number of slots in the pool. */
  size: number;
  /** Number of slots currently acquired and active. */
  active: number;
  /** Number of dormant slots ready for reuse. */
  available: number;
  /** Historical peak of simultaneously active slots. */
  peakActive: number;
  /** Number of completed `acquire()` calls since pool creation. A first acquire inside an open chunk loop counts at once and is uncounted at the loop end if its factory throws. A reuse that throws is never counted. */
  acquireCount: number;
}

/**
 * Handle returned by `useActorPool()`.
 * Queries skip a released slot; read the flag with `isEntityDormant(engine, id)`.
 * A pooled actor needs at least one component for the pool to mark it dormant.
 *
 * @template Props - Props type forwarded to `onReset()` on reuse.
 * @template _PublicAPI - Actor public API type (matches `defineActor`). Carried for type inference — not used in the interface body directly.
 */
export interface ActorPool<Props, _PublicAPI> {
  /** Name of the pooled actor, used in logs and diagnostics. */
  readonly actorName: string;
  /**
   * Acquires a slot from the pool.
   *
   * - Reuses a dormant slot when one is available. After warm-up, reuse keeps the entity. It still allocates.
   *   If an `onReset` or `onEnable` callback throws, `onDisable` then `onRelease` run, the slot goes
   *   back dormant and available, and the error is rethrown.
   * - Creates a new entity lazily when `size` has not been reached yet.
   * - Throws `PoolExhaustedError` when all slots are active.
   *
   * The arguments are those of `spawn`: the props, then an optional `SpawnPlace`. A lone place is
   * read only where the actor takes no props. A first acquire places the actor as `spawn` does. A
   * reuse moves its node before `onReset`: `at` and `rotation` beat `set.at` or `set.at3d` field
   * by field, `scale` lasts until the next acquire, and `parent` lasts one life. A place parent
   * replaces the factory parent for good: the next reuse with no `parent` makes a root, also where
   * the factory called `setParent` over the first one. In an open chunk loop a reuse poses at once,
   * and a parent spawned in that loop attaches when it ends.
   *
   * @param args - The props, forwarded to `onReset()` and used to override prefab defaults, then
   *   the place. `pool:acquire` and `onReset` get the props only.
   * @throws {PoolExhaustedError} When all slots are active and the pool cannot grow.
   * @throws {GwenSpawnAfterScopeEndError} `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`, `reason` `"disposed"` once
   *   every scope that asked for the pool was disposed, `"asleep"` while every one of them sleeps.
   *   Only when no owner is live: one awake owner is enough. Nothing is created.
   * @throws {GwenError} `CORE:PREFAB_SET_UNKNOWN_COMPONENT` when the `init` of a reuse writes a
   *   component a previous life removed from the slot. Nothing is written, no callback runs and the
   *   slot is kept: the next `acquire()` that writes it throws again.
   * @throws {GwenError} `CORE:INVALID_PARENT` when the parent of the place is destroyed or is the
   *   actor itself, or, for a `set.at3d` actor, has no 3D transform. A reuse then writes nothing,
   *   runs no callback and keeps the slot. A parent that is a child of the actor gives the same
   *   code (in 3D on a plain `Error`), but after the write: a reuse runs `onDisable` then
   *   `onRelease`.
   * @throws The error of an `onReset` or `onEnable` callback, unchanged; the slot stays available.
   */
  acquire(...args: SpawnArgs<Props>): EntityId;
  /**
   * Returns a slot to the pool (deferred to end of frame for mid-frame safety).
   * Calls `onDisable()` then `onRelease()` callbacks and marks the instance dormant.
   * A callback or a child (`useChildren()`) that throws stops neither the others nor the release,
   * and later errors are logged. At the end of the frame, the first error is emitted on the engine error bus
   * (`CORE:PLUGIN_RUNTIME_ERROR`, source `pool:<actorName>`, no target); when `destroyAll()`
   * flushes the release, it finishes its work, then rethrows the first error.
   * `onRelease` also runs inside `acquire()` when a new id replaces the id in that slot (that
   * release never throws: its first error goes on the bus and `acquire()` returns the new id),
   * and when a reuse fails because an `onReset` or `onEnable` callback threw.
   * No-op if the id is unknown or already released.
   */
  release(id: EntityId): void;
  /**
   * Destroys all slots in the pool — both dormant and active.
   * First flushes the pending releases (their `onDisable()` and `onRelease()` run), then despawns
   * every slot, which calls `onDestroy()` on every instance.
   * A release or a despawn that throws stops neither the others nor the counter reset: every other
   * slot is despawned, the counters are reset, then the first error is rethrown and later ones are
   * logged.
   * When the pool calls it itself (`engine:stop` for `scope: "global"`, scene leave for no
   * `scope`), the error is emitted on the engine error bus with no target instead.
   * Safe to call on an empty pool.
   *
   * @throws The first error of a release or a despawn, unchanged, after every other slot is despawned.
   */
  destroyAll(): void;
  /** Returns a snapshot of current pool metrics. */
  stats(): PoolStats;
  /** Subscribe to pool lifecycle events. */
  readonly hooks: Hookable<PoolHooks>;
  /**
   * The `scope` option the pool was defined with. `useActorPool()` reads it:
   * only a pool with no scope is destroyed when a scene leaves.
   * @internal
   */
  readonly scope?: PoolOptions["scope"];
}

/**
 * Value returned by `defineActorPool()`.
 * It is a definition, not a pool: it has no `acquire()`. `useActorPool()` returns
 * the {@link ActorPool} handle.
 */
export interface ActorPoolDefinition<Props, PublicAPI> {
  /** Plugin to register with `engine.use()`. It requires the actor plugin, installed first. */
  readonly plugin: GwenPlugin;
  /** Name of the pooled actor, used in logs and diagnostics. */
  readonly actorName: string;
  /** The pool behind the definition. Read it through `useActorPool()`. @internal */
  readonly _pool: ActorPool<Props, PublicAPI>;
}
