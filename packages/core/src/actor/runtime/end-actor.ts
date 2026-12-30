/**
 * @file The end of an actor: which instances are ending, and what `destroyEntity` does on the
 * entity of an actor, pooled or not.
 */

import {
  GwenError,
  type GwenEngineBase,
  type GwenPluginEngine,
  type IGwenLogger,
} from "@gwenjs/schema";
import { actorEnds } from "../../context/scope-halt.js";
import { setEntityOwner } from "../../engine/engine-entities.js";
import { asFullEngine, popEngine, pushEngine } from "../../engine/engine-local.js";
import type { EntityId } from "../../engine/engine-api";
import { CoreErrorCodes } from "../../errors.generated.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import type { ActorTables } from "./actor-context";
import type { ActorInstance } from "./types";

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

/** The instances dropped at the cut: their `onCleanup` does not run. */
const dropped = new WeakSet<object>();

/** True when `despawn` runs no `onCleanup` of `instance`. @internal */
export function isDropped(instance: object): boolean {
  return dropped.has(instance);
}

/** The engines that have started to end their actors for a stop. */
const stopping = new WeakSet<object>();

/**
 * True when a faulted `engine` ends its actors at stop: it refuses `destroyEntity`, so the entity
 * of the actor stays.
 * @internal
 */
export function keepsEntity(engine: GwenEngineBase): boolean {
  return stopping.has(engine) && asFullEngine(engine).state === "faulted";
}

/**
 * End the actors of `tables` named `only`, or all of them, each by the `despawn` of its actor, with
 * `engine` current. Their callbacks may make more: those end in a next pass. After
 * {@link END_PASSES} passes the ones left are dropped with no callback, and that is one failure.
 * Each failure goes to `fail`, and stops nothing.
 */
function endActors(
  engine: GwenEngineBase,
  tables: ActorTables,
  only: string | null,
  fail: (name: string, error: unknown) => void,
): void {
  /** The instances to end that no end has reached yet. */
  const live = () => {
    const found: { id: EntityId; name: string; instance: ActorInstance<unknown> }[] = [];
    for (const [id, instance] of tables.instances) {
      const name = tables.actors.get(id)?.name;
      if (name === undefined || (only !== null && name !== only)) continue;
      if (!ending.has(instance) && !asked.has(instance)) found.push({ id, name, instance });
    }
    return found;
  };
  const full = asFullEngine(engine);
  const previous = pushEngine(full);
  try {
    let left = live();
    for (let pass = 0; left.length > 0; pass++) {
      const cut = pass === END_PASSES;
      // Silenced before any despawn: a despawn also ends the children, which are in `left`.
      if (cut) for (const { instance } of left) silence(instance);
      for (const { id, name } of left) {
        try {
          tables.actors.get(id)?.despawn(id);
        } catch (error) {
          fail(name, error);
        }
      }
      if (cut) {
        const error = new GwenError(
          CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
          `Actors still made after ${END_PASSES} end passes: the last ones are dropped.`,
        );
        fail(left[0]?.name ?? "actor", error);
        return;
      }
      left = live();
    }
  } finally {
    popEngine(full, previous);
  }
}

/** Drop what `despawn` would run of `instance`: its `onDestroy` and its `onCleanup`. */
function silence(instance: ActorInstance<unknown>): void {
  instance._destroy = [];
  dropped.add(instance);
}

/**
 * End the actors of the plugin `name` on `engine`, for its `unuse`. Throws the first failure, so the
 * engine reports it once with the plugin as the target; the later ones go to `log`.
 * @internal
 */
export function endActorsOfPlugin(
  engine: GwenEngineBase,
  name: string,
  log: IGwenLogger | null,
): void {
  const tables = madeTables.get(engine);
  if (tables === undefined) return;
  let failure: { error: unknown } | undefined;
  endActors(engine, tables, name, (_name, error) => {
    if (!failure) failure = { error };
    else log?.error("actor threw during unuse", { error: String(error) });
  });
  if (failure) throw failure.error;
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
  actorEnds.set(engine, () => {
    stopping.add(engine);
    endActors(full, tables, null, (name, error) => {
      emitHookFailure(full, `actor:${name}`, "engine:stop", error);
    });
  });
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
