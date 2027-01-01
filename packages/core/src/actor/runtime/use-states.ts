/** @file `useStates()`: the state machine of one actor. */

import { uncheckedAt } from "@gwenjs/kit";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { popEngine, pushEngine } from "../../engine/engine-local";
import { GwenScope } from "../../context/scope.js";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { _actorCtx, _actorScopes, _poolOf } from "./actor-context";
import { hasEnded } from "./end-actor";
import { _inState, runInActor } from "./run-in-actor";
import type { ActorContext } from "./define-actor";
import type { VoidFn } from "./types";

/** One state of {@link useStates}: what runs while it is the current one. */
export interface State {
  /**
   * The state is entered. What it makes with `useTimer`, `onUpdate`, `useHook`, `onCleanup`,
   * `onEnable` and `onDisable` ends at `exit`. A release still calls the `onDisable` of the live
   * state. A `useSequence` made here is reset at `exit`, and its `play()` then does nothing.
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

/** The hookable of a state: paused on its own, or with its actor. Each keeps its own flag. */
class StateHookable extends ScopedHookable<ScopedHookable> {
  override get paused(): boolean {
    return super.paused || this._parent.pausedOnItsOwn;
  }

  override get pausedOnItsOwn(): boolean {
    return super.pausedOnItsOwn || this._parent.pausedOnItsOwn;
  }
}

/** A state scope shares the id of its actor: dropping it must not lift the isolation of the actor. */
function keepIsolation(): void {}

/** The callbacks claimed from an `enter`: no other `useStates()` claims one again. */
const claimed = /* @__PURE__ */ new WeakSet<VoidFn>();
/** What the machines of one actor share to shrink its lists. */
interface Lists {
  /** The `enter`s and their callbacks now running. A loop may be on a list, so none may shrink. */
  pinned: number;
  /** An {@link ended} may still be on a list. */
  stale: boolean;
}

/** By actor, so that the `enter` of another one holds nothing here. */
const listsOf = /* @__PURE__ */ new WeakMap<object, Lists>();

/** Stands for the callback of an ended state until its list can shrink. */
function ended(): void {}

/** `fn`, which pins `lists` while it runs. Apart: {@link claim} makes no context with no `fn`. */
function pinning(fn: VoidFn, lists: Lists): VoidFn {
  return (): void => {
    lists.pinned += 1;
    try {
      fn();
    } finally {
      lists.pinned -= 1;
    }
  };
}

/**
 * Add to `made` what an `enter` put on `list` from `from` on. Each one stays at its place, so a loop
 * on the list still reaches it, and pins the lists of its actor while it runs.
 */
function claim(list: VoidFn[], from: number, made: VoidFn[] | null, lists: Lists): VoidFn[] | null {
  for (let i = from; i < list.length; i++) {
    const fn = uncheckedAt(list, i);
    if (fn === ended || claimed.has(fn)) continue;
    const call = pinning(fn, lists);
    claimed.add(call);
    list[i] = call;
    (made ??= []).push(call);
  }
  return made;
}

/** Put {@link ended} where `list` holds one of `made`: no index moves. */
function silence(list: VoidFn[], made: readonly VoidFn[]): void {
  for (let i = 0; i < list.length; i++) {
    if (made.includes(uncheckedAt(list, i))) list[i] = ended;
  }
}

/** Remove each {@link ended} from `list`. */
function compact(list: VoidFn[]): void {
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const fn = uncheckedAt(list, i);
    if (fn !== ended) list[kept++] = fn;
  }
  list.length = kept;
}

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
  if (ctx === null || scopeOfActor === undefined || _inState.has(ctx)) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useStates");
  }
  // Typed again: the functions below are hoisted, so they do not see the check above.
  const actorScope: GwenScope = scopeOfActor;
  const { entityId, instance, engine } = ctx;
  const stateCtx: ActorContext = { entityId, instance, engine };
  _inState.add(stateCtx);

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
  /** The `onEnable` and `onDisable` that the entered state made. */
  let made: VoidFn[] | null = null;
  const lists = listsOf.get(instance) ?? { pinned: 0, stale: false };
  listsOf.set(instance, lists);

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
    try {
      run(actorScope, () => scope.dispose());
    } finally {
      // A listener of this scope may be what ends it: its round stops at a `state` it has not
      // seen. Under a sleeping scene that is `covered`, else `asleep`.
      const stop = scope._stop;
      scope._stop = stop === 2 ? 1 : 2;
      scope._hookable._onPause?.();
      scope._stop = stop;
    }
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

  /** Remove the ended callbacks of this actor, those of each of its machines, once none is pinned. */
  function shrink(): void {
    if (!lists.stale || lists.pinned > 0) return;
    lists.stale = false;
    compact(instance._enable);
    compact(instance._disable);
  }

  /** Silence what the `enter` of the ended state made, and remove it once no list is pinned. */
  function forget(): void {
    if (made !== null) {
      silence(instance._enable, made);
      silence(instance._disable, made);
      made = null;
      lists.stale = true;
    }
    shrink();
  }

  /** Enter `current`, in a scope of its own under the scope of the actor. */
  function enter(): void {
    const hookable = new StateHookable(instance._scope);
    // Born under the actor, so that its scene owns it too.
    const scope = actorScope.run(() => new GwenScope(engine, actorScope.meta, null, hookable));
    // Told, not registered: among the children of the actor, a state would change its `childCount`
    // and the order of a despawn. `drop` alone disposes it.
    scope.parent = actorScope;
    hookable.setIsolationForget(keepIsolation);
    const state = states[current];
    const mark = instance._release.length;
    const enables = instance._enable.length;
    const disables = instance._disable.length;
    entered = entering = scope;
    lists.pinned += 1;
    try {
      run(scope, () => state.enter?.());
    } finally {
      lists.pinned -= 1;
      entering = null;
      made = claim(instance._enable, enables, made, lists);
      made = claim(instance._disable, disables, made, lists);
      // The timers and sequences made here end with the state, not with the life.
      for (const cancel of instance._release.splice(mark)) scope.onCleanup(cancel);
      // The life ended inside `enter`: what it made, claimed only now, ends too.
      if (entered !== scope) {
        drop(scope);
        forget();
      }
      // A change made inside this `enter` could not shrink the lists.
      else shrink();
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
      forget();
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

  // The actor is told first: its listeners may change or end the state, so it is read after them.
  const told = instance._scope._onPause;
  instance._scope._onPause = () => {
    told?.();
    entered?._hookable._onPause?.();
  };

  instance._start.push(enter);
  instance._enable.push(enter);
  instance._disable.push(end);
  instance._destroy.push(end);
  // After the `onDisable` loop of a release or of a failed reuse, which still calls the live ones.
  instance._release.push(forget);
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
