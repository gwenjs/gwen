/**
 * @file The scopes that own the pool of one engine: every scope that asked for an unscoped pool
 * through `useActorPool`. The pool is destroyed when the last owner is gone, and refuses
 * `acquire()` only while no owner is live.
 */

import type { GwenScope } from "../../../context/scope.js";
import { GwenSpawnAfterScopeEndError, scopeName } from "../handle-scope";

/** The owners of one pool handle. @internal */
export interface PoolOwners {
  /** Add `scope`. `false` when it already owns the pool. */
  add(scope: GwenScope): boolean;
  /** Remove `scope`. `true` when it was an owner and the last one: the pool is to be destroyed. */
  remove(scope: GwenScope): boolean;
  /** Make `handle` the pool these owners belong to: `poolOwnersOf(handle)` finds them. */
  register(handle: object): void;
  /**
   * Refuse `acquire()` while no owner is live: `disposed` once every owner left, `asleep` while
   * every owner sleeps. An awake owner, or a pool never asked under a scope, passes.
   * @throws {GwenSpawnAfterScopeEndError} `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`.
   */
  assertLive(): void;
}

const ownersByHandle = new WeakMap<object, PoolOwners>();

/** The owners of a pool handle. `null` for a handle this module did not register. @internal */
export function poolOwnersOf(handle: object): PoolOwners | null {
  return ownersByHandle.get(handle) ?? null;
}

/** An empty owner set. Allocation-free to read, so `acquire()` may check it on every call. */
export function bindOwners(composable: string): PoolOwners {
  const owners: GwenScope[] = [];
  let lastLeft: GwenScope | null = null;

  return {
    add(scope) {
      if (owners.includes(scope)) return false;
      owners.push(scope);
      return true;
    },
    remove(scope) {
      const at = owners.indexOf(scope);
      if (at === -1) return false;
      owners.splice(at, 1);
      lastLeft = scope;
      return owners.length === 0;
    },
    register(handle) {
      ownersByHandle.set(handle, this);
    },
    assertLive() {
      const sleeper = owners[0];
      if (sleeper === undefined) {
        if (lastLeft !== null)
          throw new GwenSpawnAfterScopeEndError(composable, "disposed", scopeName(lastLeft));
        return;
      }
      for (let i = 0; i < owners.length; i += 1) {
        if (owners[i]?.state !== "asleep") return;
      }
      throw new GwenSpawnAfterScopeEndError(composable, "asleep", scopeName(sleeper));
    },
  };
}
