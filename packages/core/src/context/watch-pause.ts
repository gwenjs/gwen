/** @file `watchPause`: tell a plugin when a scope is paused on its own. */

import type { IGwenScope } from "@gwenjs/schema";
import { emitHookFailure } from "../hooks/report-rejected-hook.js";
import { GwenScope } from "./scope.js";

interface Watcher {
  readonly fn: (paused: boolean) => void;
  /** What `fn` heard last. */
  told: boolean;
  stopped: boolean;
}

/** The watchers of one scope. The array is replaced at a stop, never cut: a round may walk it. */
interface Watchers {
  list: Watcher[];
}

const watched = /* @__PURE__ */ new WeakMap<GwenScope, Watchers>();

function noop(): void {}

/** Tell each watcher of `scope` what it has not heard. */
function tell(scope: GwenScope, list: readonly Watcher[]): void {
  for (const watcher of list) {
    // A watcher may end the scope.
    if (scope._disposed) return;
    // Read for each one: a watcher may pause or resume, and the nested round told everyone.
    const paused = scope._hookable.pausedOnItsOwn;
    // A stopped one left the list of its scope, but this round may still hold the old array.
    if (watcher.stopped || watcher.told === paused) continue;
    watcher.told = paused;
    try {
      watcher.fn(paused);
    } catch (error) {
      emitHookFailure(scope.engine, scope.meta.id, "watchPause", error);
    }
  }
}

/** The watchers of `scope`. The first call chains them on its pause, once for its life. */
function watchersOf(scope: GwenScope): Watchers {
  const known = watched.get(scope);
  if (known !== undefined) return known;
  const watchers: Watchers = { list: [] };
  watched.set(scope, watchers);
  const before = scope._hookable._onPause;
  scope._hookable._onPause = () => {
    before?.();
    tell(scope, watchers.list);
  };
  return watchers;
}

/** A scope that is not a `GwenScope` says its pause in its states alone. */
function watchStates(scope: IGwenScope, fn: (paused: boolean) => void): () => void {
  let told: boolean | undefined;
  const hear = (paused: boolean): void => {
    if (paused === told) return;
    told = paused;
    fn(paused);
  };
  const stop = scope.onStateChange((state) => {
    // `covered` and `asleep` say nothing of a pause.
    if (state === "active" || state === "dormant") hear(state === "dormant");
  });
  try {
    hear(scope.state === "dormant");
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

/**
 * Call `fn` with whether `scope` is paused, at once, then at each change. For plugin authors: a
 * `scope.state` that reads `covered` or `asleep` says nothing of a pause, and this does.
 *
 * What counts: a `pause()` of the game, the pool of an actor, the pause of an actor for a state of
 * its `useStates()`, and a scene that pauses its systems while it enters. A modal scene and a
 * sleeping scene do not count: read `scope.state` for them.
 *
 * `fn` never gets the same answer twice in a row. It may pause or resume the scope: every watcher
 * ends with the answer that holds. Once the scope has ended, `fn` is not called. A `fn` that
 * throws at once is not kept, and the caller gets the error. A later throw goes to the error bus as
 * `CORE:PLUGIN_RUNTIME_ERROR`, and the other watchers still run.
 *
 * A scope that GWEN did not make gets `scope.state === "dormant"` at once, then follows its
 * `onStateChange` on `active` and `dormant` only. Its end is not checked, even at the first call,
 * and a later throw goes to whoever calls its listeners, not to the error bus.
 *
 * @param scope The scope to watch, such as `getCurrentScope()` in a factory.
 * @param fn Gets `true` while the scope is paused.
 * @returns The function that stops the calls.
 */
export function watchPause(scope: IGwenScope, fn: (paused: boolean) => void): () => void {
  if (!(scope instanceof GwenScope)) return watchStates(scope, fn);
  if (scope._disposed) return noop;
  const watchers = watchersOf(scope);
  const watcher: Watcher = { fn, told: scope._hookable.pausedOnItsOwn, stopped: false };
  const stop = (): void => {
    watcher.stopped = true;
    watchers.list = watchers.list.filter((other) => other !== watcher);
  };
  // Kept before the first call: a pause that `fn` makes there is told to it too.
  watchers.list.push(watcher);
  try {
    fn(watcher.told);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
