/**
 * @file The end of an actor: which instances are ending, and what `destroyEntity` does on the
 * entity of an actor, pooled or not.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { setEntityOwner } from "../../engine/engine-entities.js";
import { asFullEngine, popEngine, pushEngine } from "../../engine/engine-local.js";
import type { ActorTables } from "./actor-context";

/** The actor tables of each engine that made them. */
const madeTables = new WeakMap<object, ActorTables>();

/**
 * The tables of `engine`, without making them: a stopped engine refuses new ones. They outlive the
 * stop, emptied of every actor that ended.
 * @internal
 */
export function madeTablesOf(engine: object): ActorTables | undefined {
  return madeTables.get(engine);
}

/** The instances whose teardown has started. None is used again. */
const ending = new WeakSet<object>();

/** The instances whose factory is running, the innermost last. */
const inFactory: object[] = [];

/** The instances asked to end while their factory ran. */
const asked = new WeakSet<object>();

/** Until {@link leaveFactory}, an end of `instance` is a request. @internal */
export function enterFactory(instance: object): void {
  inFactory.push(instance);
}

/** The factory entered last returned or threw. @internal */
export function leaveFactory(): void {
  inFactory.pop();
}

/** Keep an end of `instance` for later when its factory runs. False when it does not. @internal */
export function deferEnd(instance: object): boolean {
  if (!inFactory.includes(instance)) return false;
  asked.add(instance);
  return true;
}

/** True when an end was asked while the factory of `instance` ran. @internal */
export function endAsked(instance: object): boolean {
  return asked.has(instance);
}

/** Mark the teardown of `instance` as started. False when it already was. @internal */
export function startEnding(instance: object): boolean {
  if (ending.has(instance)) return false;
  ending.add(instance);
  return true;
}

/** True once the teardown of `instance` has started: no other callback of it runs. @internal */
export function hasEnded(instance: object): boolean {
  return ending.has(instance);
}

/**
 * Make `destroyEntity` on an actor of `tables` run its `despawn`, with `engine` current. It
 * returns false on an actor that is ending or asked to end, so its callbacks still read a live
 * entity.
 * @internal
 */
export function endActorsOnDestroy(engine: GwenPluginEngine, tables: ActorTables): void {
  const full = asFullEngine(engine);
  madeTables.set(engine, tables);
  setEntityOwner(engine, (id) => {
    const instance = tables.instances.get(id);
    if (instance === undefined) return undefined;
    if (ending.has(instance) || asked.has(instance)) return false;
    const previous = pushEngine(full);
    try {
      tables.actors.get(id)?.despawn(id);
    } finally {
      popEngine(full, previous);
    }
    // A despawn that reached no instance leaves the entity to the engine.
    return ending.has(instance) || asked.has(instance) ? true : undefined;
  });
}
