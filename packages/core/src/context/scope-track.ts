/** @file Per-handler tracking and late following: a scope takes the scene it belongs to. */

import { getCurrentScope, _setCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";
import { engineKey, GwenScope } from "./scope.js";
import { lateFollow, ownerOfBorn } from "./scope-halt.js";

/** A hook handler as the hook bus calls it. */
export type TrackedHandler = (a: unknown, b: unknown, c: unknown, d: unknown) => unknown;

/** A hook handler of any arity. */
type Handler = (...args: unknown[]) => unknown;

/** The handler each tracked wrapper runs, to unwrap it when the tracking changes. */
const inners = new WeakMap<TrackedHandler, TrackedHandler>();

/** The handler under the scene switch of `call`, or `call` itself when it carries none. */
function plainOf(call: Handler): Handler {
  return inners.get(call) ?? call;
}

/**
 * `inner` run with `scene` as the current scope. The scope current before comes back after the
 * call, also when it throws. Arity 0-4 stays allocation-free; a longer call uses `apply`.
 */
export function trackedCall(scene: IGwenScope, inner: TrackedHandler): TrackedHandler {
  const tracked = function tracked(a: unknown, b: unknown, c: unknown, d: unknown): unknown {
    const previous = getCurrentScope();
    _setCurrentScope(scene);
    try {
      return arguments.length > 4
        ? Function.prototype.apply.call(inner, undefined, arguments)
        : inner(a, b, c, d);
    } finally {
      _setCurrentScope(previous);
    }
  };
  inners.set(tracked, inner);
  return tracked;
}

/** Run the handlers of `scope` and of what it owns under `scene`, or plain with null. */
export function trackScope(scope: GwenScope, scene: IGwenScope | null): void {
  const hookable = scope._hookable;
  hookable._wrap = scene === null ? undefined : (call) => trackedCall(scene, call);
  for (const slot of hookable._slots) {
    const plain = plainOf(slot.call);
    slot.call = hookable._wrap?.(plain) ?? plain;
  }
  for (const owned of scope._owned ?? []) trackScope(owned, scene);
}

/** The handler each real-step wrapper runs, to unwrap it when the clock changes. */
const steps = new WeakMap<Handler, Handler>();

/** `inner` run with the real step in place of the held one. */
function realStep(scope: GwenScope, inner: Handler): Handler {
  const real = () => inner(scope.engine.time.realDeltaTime);
  steps.set(real, inner);
  return real;
}

/**
 * `scope` takes the level, the clock and the tracking of `scene`, the scene scope it belongs to.
 * Each update-phase handler registered before the clock changed carries one wrapper that reads the
 * real step, or none: the wrapper is replaced, never stacked. (A handler registered while the scope
 * was on the real clock reads it from its registration, whatever clock the scope has later.)
 */
function follow(scope: GwenScope, scene: GwenScope): void {
  scope.realTime = scene.realTime;
  for (const slot of scope._hookable._slots) {
    if (!slot.timed) continue;
    const call = plainOf(slot.call);
    const bare = steps.get(call) ?? call;
    slot.call = scope.realTime ? realStep(scope, bare) : bare;
  }
  trackScope(scope, scene._hookable._wrap === undefined ? null : scene);
  if (scene._stop !== 0 || scope._stop !== 0) scope._halt(scene._stop);
}

/** The scopes born under a scene scope: each one added follows that scene at once. */
class FollowSet extends Set<GwenScope> {
  constructor(private readonly scene: GwenScope) {
    super();
  }

  override add(scope: GwenScope): this {
    follow(scope, this.scene);
    return super.add(scope);
  }
}

/** Turn late following on for `scene`, a scene scope just born. The scene runtime calls it when overlays are built in. */
export function installFollow(scene: GwenScope): void {
  scene._owned = new FollowSet(scene);
  lateFollow.adopt = (scope) => {
    if (scope === undefined) return;
    const ambient = GwenScope.current();
    const real = engineKey(scope.engine);
    const next = ownerOfBorn(
      real,
      ambient !== null && engineKey(ambient.engine) === real ? ambient : null,
    );
    if (next === null || next === scope.owner) return;
    scope.owner?._owned?.delete(scope);
    scope.owner = next;
    next._owned?.add(scope);
  };
}
