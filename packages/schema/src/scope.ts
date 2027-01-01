/**
 * @file Unified execution scope contract.
 *
 * Every GWEN runtime object (engine, plugin, scene, actor, system) owns a
 * `GwenScope` instance — the unified context replacing `_actorCtx`, `_sceneCtx`,
 * `_activeScopeSlot`, and `_cleanupStack`.
 *
 * @module
 */

import type { GwenEngineBase } from "./plugin.js";
import type { GwenRuntimeHookName, GwenRuntimeHooks } from "./runtime-hooks.js";
import type { GwenSceneName } from "./scene-names.js";

/** Discriminant for the runtime object that owns a scope. */
export type GwenScopeType = "engine" | "plugin" | "scene" | "actor" | "system" | "zone";

/** Immutable identity metadata attached to every `GwenScope`. */
export interface GwenScopeMeta {
  /** Runtime object category — used for filtering and devtools display. */
  readonly type: GwenScopeType;
  /** Stable unique identifier. Auto-generated as `"type#N"` if not provided. */
  readonly id: string;
  /** Human-readable name (e.g. plugin id, actor class name). */
  readonly name?: string;
  /** ECS entity ID — set for actor and system scopes. */
  readonly entityId?: bigint;
}

/**
 * What a scope is doing.
 * - `active`: its handlers run.
 * - `covered`: its scene is under a modal overlay. Update-phase handlers are skipped; render and events run.
 * - `asleep`: its scene sleeps (`keepAlive`). No handler runs.
 * - `dormant`: paused on its own (`pause()`, a released pooled actor), or, for a state of
 *   `useStates()`, its actor is paused. No handler runs.
 */
export type GwenScopeState = "active" | "covered" | "asleep" | "dormant";

/** Why the scope of a creating handle refuses a spawn: it was disposed, or its scene sleeps. */
export type ScopeEndReason = "disposed" | "asleep";

/**
 * Detail of `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`, read from the error as `error.reason` and
 * `error.scope`.
 */
export interface SpawnAfterScopeEndDetail {
  /** `disposed` after the scope ended, `asleep` while its kept scene sleeps under another. */
  readonly reason: ScopeEndReason;
  /** Name of the scope that made the handle (the scene name for a scene scope). */
  readonly scope: string;
}

/**
 * Public contract for a GWEN execution scope.
 *
 * Plugin authors type their scope references as `IGwenScope` (from `@gwenjs/schema`)
 * rather than `GwenScope` (from `@gwenjs/core`) to avoid a hard dependency on core.
 * Obtain an instance via `getCurrentScope()` from `@gwenjs/kit`.
 */
export interface IGwenScope {
  readonly meta: GwenScopeMeta;
  readonly engine: GwenEngineBase;
  /**
   * The scope above this one, or `null`. In an `enter` of `useStates()`, the current scope is the
   * one of the state and its parent is the scope of the actor, which does not count it in
   * `childCount`.
   */
  readonly parent: IGwenScope | null;
  /** What this scope is doing. See {@link GwenScopeState}. */
  readonly state: GwenScopeState;
  /** The scene scope that owns this scope, or `null` (a scope created outside any scene). */
  readonly owner: IGwenScope | null;
  /** Name of the scene that owns this scope (its own name for a scene scope), or `null`. */
  readonly scene: GwenSceneName | null;
  /** `true` when the update-phase handlers of this scope get real time (no `timeScale`, no hold). */
  readonly realTime: boolean;
  /** `true` when the scope's hooks are silenced (pool dormancy). */
  readonly paused: boolean;
  /** Number of active hook subscriptions in this scope. */
  readonly hookCount: number;
  /** Number of direct child scopes. */
  readonly childCount: number;
  /** Number of pending cleanup callbacks. */
  readonly cleanupCount: number;
  /**
   * Call `fn` each time `state` changes, with the new and the previous state. Returns the
   * function that stops it. Replaces a per-frame poll of `paused`.
   */
  onStateChange(fn: (state: GwenScopeState, previous: GwenScopeState) => void): () => void;
  /** Subscribe to a runtime hook. Returns an unsubscribe function. */
  hook<K extends GwenRuntimeHookName>(name: K, fn: GwenRuntimeHooks[K]): () => void;
  /** Register a cleanup callback — executed LIFO when this scope is disposed. */
  onCleanup(fn: () => void): void;
  /** Execute `fn` with this scope as the active scope. Always restores the previous scope. */
  run<T>(fn: () => T): T;
  /** Silence all hook callbacks (e.g. when a pool slot becomes dormant). */
  pause(): void;
  /** Re-enable all hook callbacks. */
  resume(): void;
  /**
   * Dispose this scope and all children, run cleanups LIFO. Idempotent.
   * A child or a cleanup that throws stops nothing: every other one still runs, the first error
   * in execution order is rethrown at the end, later ones are logged.
   */
  dispose(): void;
}
