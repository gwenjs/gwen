/**
 * @file The scopes that own the pool of one engine: every scope that asked for an unscoped pool
 * through `useActorPool`, but the actors of that pool. The pool is destroyed when an owner goes and
 * none in play is left, and refuses `acquire()` only while no owner is live. Out of play: a scene not
 * entered yet or ending, and what it owns.
 */

import type { GwenScope } from "../../../context/scope.js";
import type { SelfRelease } from "../actor-context";
import { GwenSpawnAfterScopeEndError, scopeName } from "../handle-scope";

/** The owners of one pool handle. @internal */
export interface PoolOwners {
  /** Add `scope`. `false` when it already owns the pool. */
  add(scope: GwenScope): boolean;
  /** Remove `scope`. `true` when it was an owner and none in play is left: destroy the pool. */
  remove(scope: GwenScope): boolean;
  /** `true` while no owner is in play. */
  idle(): boolean;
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

/** By pool handle, the self release of its installation: it tells the actors of the pool. @internal */
export const selfReleases = new WeakMap<object, SelfRelease>();

/** A scope with no scene is in play: a plugin, or an actor born after an `await`. */
function inPlay(owner: GwenScope): boolean {
  return (owner.meta.type === "scene" ? owner : owner.owner)?._outOfPlay !== true;
}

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
      return this.idle();
    },
    idle() {
      return !owners.some(inPlay);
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
