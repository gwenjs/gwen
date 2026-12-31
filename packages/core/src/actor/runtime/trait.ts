/** @file Traits: what an actor can do, asked by entity id, with no definition. */

import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { EntityId } from "../../engine/engine-api";
import { unwrapEngine, useEngine } from "../../engine/engine-local";
import { _actorCtx, _actorScopes } from "./actor-context";
import { hasEnded, madeTablesOf } from "./end-actor";
import { isAsleep } from "./instance-api";
import { _inState } from "./run-in-actor";

/**
 * The key of what `useTrait()` gave, by the scope of the life: a hot swap makes a new scope. It is
 * not exported, so a trait has no field that a kit can read.
 */
const GIVEN: unique symbol = /* @__PURE__ */ Symbol("gwen.trait.given");

/** One thing an actor can do. Made by {@link defineTrait}: two values are two traits. */
export interface Trait<T extends object> {
  /** For messages only. */
  readonly name: string;
  /** What the actors gave. Read it with `useTraitOf()`. */
  readonly [GIVEN]: WeakMap<object, T>;
}

/**
 * Declares a trait. Export it from a module that the actors and their readers both import: they
 * need not import each other. A trait that nobody uses leaves the bundle.
 *
 * @param name - For messages only. Two traits of the same name are two traits.
 */
/* @__NO_SIDE_EFFECTS__ */
export function defineTrait<T extends object>(name: string): Trait<T> {
  return Object.freeze({ name, [GIVEN]: new WeakMap<object, T>() });
}

/**
 * Says that the actor whose factory is running has `trait`. A second call with the same trait
 * replaces the first one.
 *
 * @param trait - The trait.
 * @param impl - What `useTraitOf(trait)` gives for this actor: this very object.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor factory is running, the
 *   `enter` and `exit` of a `useStates()` state included.
 */
export function useTrait<T extends object>(trait: Trait<T>, impl: NoInfer<T>): void {
  const ctx = _actorCtx.get();
  if (ctx === null || _inState.has(ctx)) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useTrait");
  }
  const { instance } = ctx;
  const life = instance._scope;
  trait[GIVEN].set(life, impl);
  // A hot swap whose factory throws disposes the actor scope and keeps the instance.
  // A normal end keeps it: every callback of the teardown gets the same answer as in production.
  if (__GWEN_DEV__) {
    _actorScopes.get(instance)?.onCleanup(() => {
      if (!hasEnded(instance)) trait[GIVEN].delete(life);
    });
  }
}

/**
 * Asks the actor of an entity id, for example the id a contact gives, for `trait`. The reader keeps
 * the engine it was made on. A read allocates nothing.
 *
 * The reader gives `undefined` for an actor without the trait, an entity that is not an actor, a
 * destroyed actor, a sleeping one and one whose factory waits for an open chunk loop. While its
 * `onDestroy` and `onCleanup` run, the actor still answers.
 *
 * @param trait - The trait.
 * @returns The reader: the object the actor gave to `useTrait()`, or `undefined`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` naming `useTraitOf` when no engine is current.
 */
export function useTraitOf<T extends object>(trait: Trait<T>): (entity: EntityId) => T | undefined {
  const engine = unwrapEngine(useEngine("useTraitOf"));
  return (entity) => {
    const instance = madeTablesOf(engine)?.instances.get(entity);
    if (instance === undefined || isAsleep(instance)) return undefined;
    return trait[GIVEN].get(instance._scope);
  };
}
