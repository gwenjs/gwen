/**
 * @file The end of an actor: which instances are ending, and what `destroyEntity` does on the
 * entity of a plain actor. A pooled actor is not ended here yet.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";
import { setEntityOwner } from "../../engine/engine-entities.js";
import { asFullEngine, popEngine, pushEngine } from "../../engine/engine-local.js";
import type { ActorTables } from "./actor-context";

/** The instances whose teardown has started. None is used again. */
const ending = new WeakSet<object>();

/** Mark the teardown of `instance` as started. False when it already was. @internal */
export function startEnding(instance: object): boolean {
  if (ending.has(instance)) return false;
  ending.add(instance);
  return true;
}

/**
 * Make `destroyEntity` on a plain actor of `tables` run its `despawn`, with `engine` current. It
 * returns false on an actor that is ending, so its callbacks still read a live entity.
 * @internal
 */
export function endActorsOnDestroy(engine: GwenPluginEngine, tables: ActorTables): void {
  const full = asFullEngine(engine);
  setEntityOwner(engine, (id) => {
    const instance = tables.instances.get(id);
    // A pooled actor keeps the plain destroy: its pool owns the slot.
    if (instance === undefined || tables.poolRelease.has(id)) return undefined;
    if (ending.has(instance)) return false;
    const previous = pushEngine(full);
    try {
      tables.actors.get(id)?.despawn(id);
    } finally {
      popEngine(full, previous);
    }
    // A despawn that reached no instance leaves the entity to the engine.
    return ending.has(instance) ? true : undefined;
  });
}
