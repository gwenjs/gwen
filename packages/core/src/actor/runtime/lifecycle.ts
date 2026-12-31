import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { VoidFn } from "./types";
import { _actorCtx } from "./actor-context";
import { _inState } from "./run-in-actor";

// ─── Actor-level lifecycle composables ────────────────────────────────────────

/**
 * Registers a callback to run **once**, right after the factory. Inside an open
 * chunk loop it runs when the outermost loop closes.
 *
 * Must be called synchronously inside a {@link defineActor} factory function.
 *
 * @param fn - The callback to invoke on actor start.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 *
 * @example
 * ```typescript
 * defineActor(MyPrefab, () => {
 *   onStart(() => console.log('actor started'))
 * })
 * ```
 */
export function onStart(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onStart");
  }
  ctx.instance._start.push(fn);
}

/**
 * For plugin authors (a game uses {@link onStart}): registers a callback to run **once** after the
 * actor factory, before every `onStart`. A hot swap runs it again, a pool reuse does not. It runs
 * outside the actor context. A throw aborts the spawn as an `onStart` throw does.
 *
 * Must be called synchronously inside a {@link defineActor} factory function. The `enter` and
 * `exit` of a `useStates()` state are not one.
 *
 * @param fn - The callback to invoke at the end of the factory.
 * @returns `true` in a factory. In a state it registers nothing and answers `false`: `fn` never runs.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onFactoryEnd(fn: VoidFn): boolean {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onFactoryEnd");
  }
  if (_inState.has(ctx)) return false;
  (ctx.instance._factoryEnd ??= []).push(fn);
  return true;
}

/**
 * Registers a callback to run **once** when the actor is despawned.
 *
 * Must be called synchronously inside a {@link defineActor} factory function.
 *
 * @param fn - The callback to invoke on actor destruction.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 *
 * @example
 * ```typescript
 * defineActor(MyPrefab, () => {
 *   onDestroy(() => console.log('actor destroyed'))
 * })
 * ```
 */
export function onDestroy(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onDestroy");
  }
  ctx.instance._destroy.push(fn);
}

/**
 * Registers a callback invoked when this actor instance is returned to a pool
 * via `pool.release(id)`. Use it to clean up external state such as physics
 * bodies, audio, or tweens. Not called by `despawn()`. Also called, after
 * `onDisable`, when a reuse fails because an `onReset` or `onEnable` callback threw.
 * One that throws during a release flushed by `pool.release()` stops neither the other
 * callbacks nor that release.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback invoked on pool release.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onRelease(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onRelease");
  }
  ctx.instance._release.push(fn);
}

/**
 * Registers a callback invoked when this actor instance is reacquired from a
 * pool via `pool.acquire(props)`. Use it to reset component data and any
 * internal state using the new props. Called after component defaults, then
 * prefab defaults, are written into the existing components automatically.
 * If it throws, `acquire()` runs `onDisable` then `onRelease`, puts the slot back
 * dormant and rethrows the error.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback receiving the new props passed to `acquire()`.
 * @template Props - The props type inferred from `defineActor`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onReset<Props = unknown>(fn: (props: Props) => void): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onReset");
  }
  ctx.instance._reset.push(fn as (props: unknown) => void); // boundary: the instance registry erases the Props type of reset callbacks
}

/**
 * Registers a callback fired when a pool takes this actor again with
 * `pool.acquire()`. Not fired at the first spawn, nor by `scope.resume()`: for
 * a pause, listen with `onStateChange` on `getCurrentScope()` of `@gwenjs/kit`.
 *
 * Use this to reset visual or audio state when a pooled actor becomes active
 * again. Called after `onReset` when re-acquiring from a pool. If it throws,
 * `acquire()` runs `onDisable` then `onRelease`, puts the slot back dormant and
 * rethrows the error.
 *
 * Must be called synchronously inside a `defineActor()` factory function, or in
 * the `enter` of a `useStates()` state: it then ends with that state.
 *
 * @param fn - Callback invoked when the actor is enabled.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onEnable(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onEnable");
  }
  ctx.instance._enable.push(fn);
}

/**
 * Registers a callback fired when this actor goes back to its pool with
 * `pool.release()`. Not fired by `despawn()`, nor by `scope.pause()`: for a
 * pause, listen with `onStateChange` on `getCurrentScope()` of `@gwenjs/kit`.
 *
 * Use this to clean up or hide visual state when a pooled actor becomes
 * dormant. Called before `onRelease` when releasing to a pool, and when a reuse
 * fails because an `onReset` or `onEnable` callback threw. One that throws during
 * a release flushed by `pool.release()` stops neither the other callbacks nor that release.
 *
 * Must be called synchronously inside a `defineActor()` factory function, or in
 * the `enter` of a `useStates()` state: it then ends with that state, and a
 * release still calls the one of the live state.
 *
 * @param fn - Callback invoked when the actor is disabled.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onDisable(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onDisable");
  }
  ctx.instance._disable.push(fn);
}
