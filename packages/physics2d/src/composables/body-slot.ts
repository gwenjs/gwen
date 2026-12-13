/**
 * @file The box collider an actor asks for and the way to rebuild its dynamic body, shared by
 * `useBoxCollider()` and `useDynamicBody()` so both call orders end with one dynamic body.
 */
import { onDestroy } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import type { ColliderOptions, Physics2DAPI } from "../types/index";

/** A box collider, in half-extents and options of `addBoxCollider`. */
export interface BoxSpec {
  readonly hw: number;
  readonly hh: number;
  readonly opts: ColliderOptions;
}

/** What `useBoxCollider()` and `useDynamicBody()` know of one actor's body. */
export interface BodySlot {
  /** The box collider of the actor. It replaces the default collider of a dynamic body. */
  box: BoxSpec | undefined;
  /**
   * Set by `useDynamicBody()`: removes the body and registers it again with the box of `box`.
   * Returns the body handle.
   */
  rebuild: (() => number) | undefined;
}

const slots = new WeakMap<Physics2DAPI, Map<EntityId, BodySlot>>();

/**
 * The slot of the actor being built. The first call of a factory creates it and drops it when the
 * actor is destroyed.
 *
 * @param physics - The physics service of the engine.
 * @param entityId - Entity of the actor.
 */
export function bodySlotOf(physics: Physics2DAPI, entityId: EntityId): BodySlot {
  let ofWorld = slots.get(physics);
  if (ofWorld === undefined) {
    ofWorld = new Map();
    slots.set(physics, ofWorld);
  }
  const known = ofWorld.get(entityId);
  if (known !== undefined) return known;
  const created: BodySlot = { box: undefined, rebuild: undefined };
  const world = ofWorld;
  world.set(entityId, created);
  onDestroy(() => void world.delete(entityId));
  return created;
}
