/** @file `useStates()`: the state machine of one actor. */

import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { GwenScope } from "../../context/scope.js";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { _actorCtx, _actorScopes, _poolOf } from "./actor-context";
import { hasEnded } from "./end-actor";
import { runInActor } from "./run-in-actor";
import type { ActorContext } from "./define-actor";

/** One state of {@link useStates}: what runs while it is the current one. */
export interface State {
  /**
   * The state is entered. What it makes with `useTimer`, `onUpdate`, `useHook` and `onCleanup` ends
   * at `exit`. A `useSequence` made here is reset at `exit`, and its `play()` then does nothing.
   */
  enter?(): void;
  /** Once per update, with the delta time in seconds, while the state is the current one. */
  update?(dt: number): void;
  /** The state is left, or the life of the actor ends. */
  exit?(): void;
}

/** The handle of {@link useStates}. */
export interface States<S extends string> {
  /** The state of the actor. */
  readonly current: S;
  /**
   * Leave the current state and enter `state`, then return. The current state again does nothing.
   * From an `enter` or an `exit`, the change waits for the next update. In the factory or in
   * `onReset`, it picks the first state of this life. Once the life is over, it does nothing.
   */
  go(state: S): void;
}

/** The contexts an `enter` or an `exit` runs in: they are not a factory. */
const inState = /* @__PURE__ */ new WeakSet<ActorContext>();

/** A state scope shares the id of its actor: dropping it must not lift the isolation of the actor. */
function keepIsolation(): void {}

/**
 * A state machine for the actor whose factory is running.
 *
 * Each life starts in `first`: its `enter` runs in call order with `onStart`, then with `onEnable`
 * on each reuse from a pool. A pool release, a despawn and `destroyEntity` run `exit`.
 *
 * @param first - The state each life starts in.
 * @param states - The states by name.
 * @returns The current state and `go()`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor factory is running.
 */
export function useStates<S extends string>(
  first: NoInfer<S>,
  states: { readonly [K in S]: State },
): States<S> {
  const ctx = _actorCtx.get();
  const scopeOfActor = ctx === null ? undefined : _actorScopes.get(ctx.instance);
  if (ctx === null || scopeOfActor === undefined || inState.has(ctx)) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useStates");
  }
  // Typed again: the functions below are hoisted, so they do not see the check above.
  const actorScope: GwenScope = scopeOfActor;
  const { entityId, instance, engine } = ctx;
  const stateCtx: ActorContext = { entityId, instance, engine };
  inState.add(stateCtx);

  let current: S = first;
  /** What a `go` of an `enter` or an `exit` asked for. The next update takes it. */
  let pending: S | undefined;
  /** The life ended. A hot swap of an actor asleep in its pool starts so. */
  let over = _poolOf.has(instance) && instance._scope.pausedOnItsOwn;
  /** The scope of the entered state, or null when none is entered. */
  let entered: GwenScope | null = null;
  /** The scope whose `enter` is running. */
  let entering: GwenScope | null = null;
  /** An `enter` or an `exit` is running. */
  let busy = false;

  /** Run `fn` as this actor, on its engine, with `scope` current. */
  function run(scope: GwenScope, fn: () => void): void {
    const previous = pushEngine(engine);
    const outer = busy;
    busy = true;
    try {
      runInActor(stateCtx, () => scope.run(fn));
    } finally {
      busy = outer;
      popEngine(engine, previous);
    }
  }

  /** End what an `enter` made. A dispatch in progress still holds its handlers: the stop mutes them. */
  function drop(scope: GwenScope): void {
    scope._hookable._setStop(2);
    run(actorScope, () => scope.dispose());
  }

  /** `exit` of the entered state, then drop what its `enter` made. */
  function leave(): void {
    const left = entered;
    if (left === null) return;
    entered = null;
    const state = states[current];
    try {
      run(actorScope, () => state.exit?.());
    } finally {
      // One whose `enter` still runs is dropped when that returns.
      if (left !== entering) drop(left);
    }
  }

  /** Enter `current`, in a scope of its own under the scope of the actor. */
  function enter(): void {
    const hookable = new ScopedHookable(instance._scope);
    // Born under the actor, so that its scene owns it too.
    const scope = actorScope.run(() => new GwenScope(engine, actorScope.meta, null, hookable));
    hookable.setIsolationForget(keepIsolation);
    const state = states[current];
    const mark = instance._release.length;
    entered = entering = scope;
    try {
      run(scope, () => state.enter?.());
    } finally {
      entering = null;
      // The timers and sequences made here end with the state, not with the life.
      for (const cancel of instance._release.splice(mark)) scope.onCleanup(cancel);
      // The life ended inside `enter`.
      if (entered !== scope) drop(scope);
    }
  }

  /** From the entered state to `to`. A throwing `exit` still lets `to` be entered. */
  function change(to: S): void {
    let failure: { error: unknown } | undefined;
    try {
      leave();
    } catch (error) {
      failure = { error };
    }
    // An `exit` that ended the life enters nothing.
    if (!over) {
      current = to;
      try {
        enter();
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure) throw failure.error;
  }

  /** The life ends: `exit` once, then back to `first`, whatever `exit` asked. */
  function end(): void {
    if (over) return;
    over = true;
    pending = undefined;
    try {
      leave();
    } finally {
      current = first;
    }
  }

  actorScope.hook("engine:update", (dt) => {
    if (entered === null) return;
    if (pending !== undefined) {
      const to = pending;
      pending = undefined;
      if (to !== current) change(to);
      // The new state may have ended the life.
      if (entered === null) return;
    }
    states[current].update?.(dt);
  });

  instance._start.push(enter);
  instance._enable.push(enter);
  instance._disable.push(end);
  instance._destroy.push(end);
  // First, so that a `go` of any `onReset` reaches the new life.
  instance._reset.unshift(() => {
    over = false;
  });

  return {
    get current() {
      return current;
    },
    go(state: S): void {
      if (over || hasEnded(instance)) return;
      if (busy) {
        pending = state;
        return;
      }
      pending = undefined;
      // Not entered yet: this picks the state of the life.
      if (entered === null) current = state;
      else if (state !== current) change(state);
    },
  };
}
