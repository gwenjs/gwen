/**
 * @file The end of an actor: which instances are ending, and what `destroyEntity` does on the
 * entity of an actor, pooled or not.
 */

import { GwenError, type GwenPluginEngine } from "@gwenjs/schema";
import { actorEnds } from "../../context/scope-halt.js";
import { setEntityOwner } from "../../engine/engine-entities.js";
import { asFullEngine, popEngine, pushEngine } from "../../engine/engine-local.js";
import type { EntityId } from "../../engine/engine-api";
import { CoreErrorCodes } from "../../errors.generated.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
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

/** How many passes end the actors that callbacks make while others end. */
const END_PASSES = 8;

/** True in the pass after the last one: `despawn` runs no `onDestroy` and no `onCleanup`. @internal */
export let cutting = false;

/** True while a stop ends the actors: a faulted engine then keeps their entities. @internal */
export let atStop = false;

/**
 * Make `destroyEntity` on an actor of `tables` run its `despawn`, with `engine` current. It
 * returns false on an actor that is ending or asked to end, so its callbacks still read a live
 * entity. The engine also keeps, in {@link actorEnds}, what ends the actors: at its stop, and at
 * the `unuse` of one plugin.
 *
 * That end runs the `despawn` of each live actor named `only`, or of all of them for a stop. Their
 * callbacks may make more: those end in a next pass. After {@link END_PASSES} passes the ones left
 * are dropped with no callback, and that is one failure. A failure stops nothing. At stop each one
 * goes to the error bus; else the first is thrown at the end, so the engine reports it with the
 * plugin of `only` as the target, and the later ones are logged.
 * @internal
 */
export function endActorsOnDestroy(engine: GwenPluginEngine, tables: ActorTables): void {
  const full = asFullEngine(engine);
  madeTables.set(engine, tables);
  const end = (id: EntityId): boolean | undefined => {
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
  };
  setEntityOwner(engine, end);
  actorEnds.set(engine, (only) => {
    const stop = only === undefined;
    let failure: { error: unknown } | undefined;
    let told = false;
    const fail = (name: string, error: unknown): void => {
      if (stop) emitHookFailure(full, `actor:${name}`, "engine:stop", error);
      else if (failure) full.logger.error("actor threw during unuse", { error: String(error) });
      else failure = { error };
    };
    atStop = stop;
    try {
      for (let pass = 0; pass <= END_PASSES; pass++) {
        cutting = pass === END_PASSES;
        for (const [id, { name }] of [...tables.actors]) {
          if (!stop && name !== only) continue;
          try {
            if (end(id) !== false && cutting && !told) {
              told = true;
              const message = `Actors are still made after ${END_PASSES} end passes: the last ones are dropped.`;
              fail(name, new GwenError(CoreErrorCodes.PLUGIN_RUNTIME_ERROR, message));
            }
          } catch (error) {
            fail(name, error);
          }
        }
      }
    } finally {
      // Module state: the next engine of the process reads it.
      cutting = atStop = false;
    }
    if (failure) throw failure.error;
  });
}
