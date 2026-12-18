/** @file Per-handler tracking: with several scenes awake, a handler runs with its own scene current. */

import { getCurrentScope, _setCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

/** A hook handler as the hook bus calls it. */
export type TrackedHandler = (a: unknown, b: unknown, c: unknown, d: unknown) => unknown;

/**
 * `inner` run with `scene` as the current scope. The scope current before comes back after the
 * call, also when it throws. Arity 0-4 stays allocation-free; a longer call uses `apply`.
 */
export function trackedCall(scene: IGwenScope, inner: TrackedHandler): TrackedHandler {
  return function tracked(a: unknown, b: unknown, c: unknown, d: unknown): unknown {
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
}
