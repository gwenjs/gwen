/**
 * @file Unified execution context for GWEN runtime.
 *
 * Every GWEN runtime object (engine, plugin, scene, actor, system) owns a
 * `GwenScope` instance. A scope encapsulates:
 * - A `ScopedHookable` for subscribing to runtime hooks with automatic pause/resume
 * - LIFO cleanup callbacks registered via `onCleanup()`
 * - A parent-child hierarchy — disposing a parent automatically disposes all children first
 *
 * @internal Framework use only. Plugin authors use `getCurrentScope()` from `@gwenjs/kit`.
 *
 * @module
 */

import type { Hookable } from "hookable";
import type {
  EngineErrorBus,
  GwenEngineBase,
  GwenRuntimeHookName,
  GwenRuntimeHooks,
  GwenSceneName,
  GwenScopeMeta,
  GwenScopeState,
  IGwenScope,
} from "@gwenjs/schema";
import { assertHookName } from "../hooks/hook-name.js";
import { getCurrentScope, _setCurrentScope } from "@gwenjs/kit";
import { isUpdateHook, ScopedHookable } from "../hooks/scoped-hookable.js";
import { enterSystemDepth, leaveSystemDepth } from "./system-depth.js";
import { isRecord } from "../utils/guards.js";
import { forgetTarget, guardHandler, isThenable, targetFromScopeMeta } from "./error-isolation.js";
import { ownerOfBorn } from "./scope-halt.js";
import { emitHookFailure } from "../hooks/report-rejected-hook.js";

let _scopeIdCounter = 0;

function noopStop(): void {}

/**
 * What a scope runs on: the engine base surface, the real hook bus behind `hooks`, the frame
 * counter and the error bus. Every `GwenEngine` is one.
 */
export interface ScopeEngine extends GwenEngineBase {
  readonly hooks: Hookable<GwenRuntimeHooks> & GwenEngineBase["hooks"];
  readonly frameCount: number;
  readonly errors: EngineErrorBus;
}

/**
 * Unified execution context for every GWEN runtime object (engine, plugin, scene, actor, system).
 *
 * A scope encapsulates:
 * - A `ScopedHookable` for subscribing to runtime hooks with automatic pause/resume
 * - LIFO cleanup callbacks registered via `onCleanup()`
 * - A parent-child hierarchy — disposing a parent automatically disposes all children first
 *
 * @internal Framework use only. Plugin authors use `getCurrentScope()` from `@gwenjs/kit`.
 */
export class GwenScope implements IGwenScope {
  readonly meta: GwenScopeMeta;
  readonly engine: ScopeEngine;
  readonly parent: GwenScope | null;

  private _hookable: ScopedHookable;
  private _cleanups: (() => void)[] = [];
  private _children: GwenScope[] = [];
  /** The scopes born under this scene scope, null on any other scope. Halting walks it, not `_children`. */
  private _owned: Set<GwenScope> | null = null;
  private _disposed = false;
  private _hookCount = 0;
  private _stateFns: ((state: GwenScopeState, previous: GwenScopeState) => void)[] | null = null;
  private _seen: GwenScopeState = "active";

  /**
   * The scene scope that owns this scope, set when the scope is born. Always null for a scene
   * scope and on an engine whose scene runtime did not turn ownership on.
   */
  owner: GwenScope | null = null;
  /** `true`: update-phase handlers get real time. The simulation clock is the default. */
  realTime = false;
  /** @internal The name of the scene this scope is the scope of. Set by the scene runtime. */
  sceneName: GwenSceneName | null = null;

  get hookCount(): number {
    return this._hookCount;
  }

  get childCount(): number {
    return this._children.length;
  }

  get cleanupCount(): number {
    return this._cleanups.length;
  }

  get paused(): boolean {
    return this._hookable.paused;
  }

  /** What this scope is doing: active, covered, asleep or dormant (paused on its own). */
  get state(): GwenScopeState {
    const stop = this._stop;
    if (stop !== 0) return stop === 2 ? "asleep" : "covered";
    return this._hookable.pausedOnItsOwn ? "dormant" : "active";
  }

  /** The name of the scene that owns this scope (its own for a scene scope), or null. */
  get scene(): GwenSceneName | null {
    const scene = this.meta.type === "scene" ? this : this.owner;
    return scene === null ? null : scene.sceneName;
  }

  /** Call `fn` on each change of `state`. Returns the function that stops it. */
  onStateChange(fn: (state: GwenScopeState, previous: GwenScopeState) => void): () => void {
    if (this._disposed) return noopStop;
    (this._stateFns ??= []).push(fn);
    return () => {
      const at = this._stateFns?.indexOf(fn) ?? -1;
      if (at !== -1) this._stateFns?.splice(at, 1);
    };
  }

  /** Tell the listeners if `state` moved since the last call. */
  private _sync(): void {
    const previous = this._seen;
    const state = this.state;
    if (state === previous) return;
    this._seen = state;
    if (this._stateFns === null) return;
    // A listener may change the state again. The nested call told everyone: stop this round.
    for (const fn of this._stateFns.slice()) {
      if (this._seen !== state) return;
      try {
        fn(state, previous);
      } catch (error) {
        // A listener that throws is reported: the cascade and the other listeners go on.
        emitHookFailure(this.engine, this.meta.id, "onStateChange", error);
      }
    }
  }

  /** The stop level of this scope alone: 0 running, 1 covered, 2 asleep. @internal */
  private _stop: 0 | 1 | 2 = 0;

  /**
   * Set the stop level of this scope, then of every scope it owns, at the same level. Called only
   * by the scene runtime: cover and sleep are not public (decision 22). A `pause()` is untouched:
   * waking an owned scope leaves it dormant.
   * @internal
   */
  _halt(level: 0 | 1 | 2): void {
    this._stop = level;
    this._hookable._setStop(level);
    this._sync();
    for (const scope of this._owned ?? []) scope._halt(level);
  }

  /**
   * Take the level, the clock and the tracking of `scene`, the scene scope this scope belongs to
   * now. A scope born under a covered scene is born covered.
   */
  private _follow(scene: GwenScope): void {
    this.realTime = scene.realTime;
    this._hookable._track(scene._hookable._scene);
    if (scene._stop !== 0 || this._stop !== 0) this._halt(scene._stop);
  }

  /**
   * A pooled scope acquired now follows the scene current now: its owner, level, clock and
   * tracking change at once. Nothing changes when no scene is current.
   * @internal
   */
  _adoptCurrent(): void {
    const real = engineKey(this.engine);
    const ambient = GwenScope.current();
    const next = ownerOfBorn(
      real,
      ambient !== null && engineKey(ambient.engine) === real ? ambient : null,
    );
    if (next === null || next === this.owner) return;
    this.owner?._owned?.delete(this);
    this.owner = next;
    next._owned?.add(this);
    this._follow(next);
  }

  /** Run the handlers of this scope and of what it owns under `scene`, or plain with null. @internal */
  _track(scene: GwenScope | null): void {
    this._hookable._track(scene);
    for (const scope of this._owned ?? []) scope._track(scene);
  }

  static current(): GwenScope | null {
    const slot = getCurrentScope();
    if (!(slot instanceof GwenScope)) return null;
    return slot;
  }

  /** @internal */
  static _setCurrent(scope: GwenScope | null): void {
    _setCurrentScope(scope);
  }

  constructor(
    engine: ScopeEngine,
    meta: Omit<GwenScopeMeta, "id"> & { id?: string },
    parent: GwenScope | null = null,
    customHookable?: ScopedHookable,
  ) {
    const id = meta.id ?? `${meta.type}#${++_scopeIdCounter}`;
    this.engine = engine;
    const resolvedMeta: GwenScopeMeta = { ...meta, id };
    this.meta = Object.freeze(resolvedMeta);
    this.parent = parent;
    this._hookable = customHookable || new ScopedHookable(engine.hooks);
    // A hookable can arrive already paused (a hot-swapped dormant actor): start from its state.
    this._seen = this.state;
    this._hookable._onPause = () => {
      this._sync();
    };
    this._hookable.setIsolationForget(() => {
      forgetTarget(engine, this.meta.id);
    });
    if (parent) parent._children.push(this);
    if (meta.type !== "scene") {
      const real = engineKey(engine);
      const ambient = GwenScope.current();
      // A scope current on another engine owns nothing here (`engine.run` keeps the scope).
      this.owner = ownerOfBorn(
        real,
        ambient !== null && engineKey(ambient.engine) === real ? ambient : null,
      );
      this.owner?._owned?.add(this);
      if (this.owner !== null) this._follow(this.owner);
    } else {
      this._owned = new Set();
    }
  }

  run<T>(fn: () => T): T {
    const prev = getCurrentScope();
    _setCurrentScope(this);
    try {
      return fn();
    } finally {
      _setCurrentScope(prev);
    }
  }

  hook<K extends GwenRuntimeHookName>(name: K, fn: GwenRuntimeHooks[K]): () => void {
    assertHookName(name, "scope.hook", false);
    this._hookCount++;
    const target = targetFromScopeMeta(this.meta);
    const call = fn as (...args: unknown[]) => unknown; // boundary: guardHandler wraps any hook handler, so it takes an untyped function where fn is typed for hook K
    // A real-time scope reads the real step on every update-phase hook. Chosen once, here:
    // a simulation-clock scope pays nothing.
    const timed =
      this.realTime && isUpdateHook(name) ? () => call(this.engine.time.realDeltaTime) : call;
    const guarded = guardHandler(timed, target, String(name), this.engine);
    const scopeEngine: unknown = this.engine;
    let tracked =
      this.meta.type === "system" && isScopeEngine(scopeEngine)
        ? withSystemDepth(scopeEngine, guarded)
        : guarded;
    if (__GWEN_DEV__) {
      // A plugin update hook is a per-entity caller too. The key is the real engine.
      if (this.meta.type === "plugin" && isScopeEngine(scopeEngine) && isUpdatePhaseHook(name)) {
        tracked = withSystemDepth(realEngineOf(scopeEngine), guarded);
      }
    }
    const unsub = this._hookable.hook(name, tracked as GwenRuntimeHooks[K]); // boundary: tracked is the untyped wrapper; hook() wants the intersection of every hook signature for a generic K
    return () => {
      unsub();
      this._hookCount--;
    };
  }

  onCleanup(fn: () => void): void {
    this._cleanups.push(fn);
  }

  pause(): void {
    this._hookable.pause();
  }

  resume(): void {
    this._hookable.resume();
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._stateFns = null;

    // A throw stops nothing: the first error in execution order is rethrown at the end.
    let failure: { error: unknown } | undefined;

    // Dispose children first (last registered first)
    for (let i = this._children.length - 1; i >= 0; i--) {
      try {
        this._children[i]?.dispose();
      } catch (error) {
        if (failure) this._logFailure(error);
        else failure = { error };
      }
    }
    this._children = [];

    // Dispose the hookable (unregister all handlers)
    this._hookable.dispose();

    // Run cleanups in LIFO order
    const cleanups = this._cleanups;
    this._cleanups = [];
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try {
        cleanups[i]?.();
      } catch (error) {
        if (failure) this._logFailure(error);
        else failure = { error };
      }
    }

    // Unregister from parent
    if (this.parent) {
      const idx = this.parent._children.indexOf(this);
      if (idx !== -1) this.parent._children.splice(idx, 1);
    }

    // An owned scope leaves the cascade of its scene.
    this.owner?._owned?.delete(this);

    if (failure) throw failure.error;
  }

  private _logFailure(error: unknown): void {
    this.engine.logger.child(`scope:${this.meta.id}`).error("cleanup threw during scope dispose", {
      scopeType: this.meta.type,
      error: String(error),
    });
  }
}

/** `engine` is `GwenEngineBase` and has no frame counter. System hooks need one. */
function isScopeEngine(value: unknown): value is ScopeEngine {
  if (!isRecord(value)) return false;
  const frameCount: unknown = value.frameCount;
  const errors: unknown = value.errors;
  if (typeof frameCount !== "number") return false;
  if (!isRecord(errors)) return false;
  return typeof errors.emit === "function";
}

/** Key of the engine behind a setup proxy. It must equal `gwenEngineSelf` in `engine/engine-local.ts`. */
const ENGINE_SELF: unique symbol = Symbol.for("@gwenjs/engine");

/** An engine that may serve its real engine under {@link ENGINE_SELF}. */
interface MaybeEngineSelf {
  readonly [ENGINE_SELF]?: unknown;
}

/**
 * The engine behind a setup proxy, or the engine itself.
 * The key must equal `gwenEngineSelf` in `engine/engine-local.ts`. It is not imported because
 * that file imports `engine/context.ts`, which imports this file: a value import closes a cycle.
 */
function realEngineOf(engine: ScopeEngine & MaybeEngineSelf): ScopeEngine {
  const inner: unknown = engine[ENGINE_SELF];
  return isScopeEngine(inner) ? inner : engine;
}

/** The real engine behind `engine`, which may be a setup proxy: the key of per-engine state. */
function engineKey(engine: GwenEngineBase & MaybeEngineSelf): object {
  const inner: unknown = engine[ENGINE_SELF];
  return isRecord(inner) ? inner : engine;
}

type GuardedHook = (a: unknown, b: unknown, c: unknown, d: unknown) => unknown;

/** True for the three update-phase events. Plugin handlers on these count as per-entity callers. */
export function isUpdatePhaseHook(event: string): boolean {
  return (
    event === "engine:before-update" || event === "engine:update" || event === "engine:after-update"
  );
}

/**
 * System hooks, and plugin update-phase hooks in dev. Depth stays up until a returned thenable settles.
 * A sync hook drops it before returning, including when the guard swallows a throw.
 */
export function withSystemDepth(engine: GwenEngineBase, handler: GuardedHook): GuardedHook {
  return function tracked(a: unknown, b: unknown, c: unknown, d: unknown): unknown {
    enterSystemDepth(engine);
    try {
      const result =
        arguments.length > 4
          ? Function.prototype.apply.call(handler, undefined, arguments)
          : handler(a, b, c, d);
      if (!isThenable(result)) {
        leaveSystemDepth(engine);
        return result;
      }
      return settleSystemDepth(engine, result);
    } catch (error: unknown) {
      leaveSystemDepth(engine);
      throw error;
    }
  };
}

function settleSystemDepth(
  engine: GwenEngineBase,
  result: PromiseLike<unknown>,
): PromiseLike<unknown> {
  let left = false;
  const leave = (): void => {
    if (left) return;
    left = true;
    leaveSystemDepth(engine);
  };
  return result.then(
    (value: unknown) => {
      leave();
      return value;
    },
    (error: unknown) => {
      leave();
      throw error;
    },
  );
}
