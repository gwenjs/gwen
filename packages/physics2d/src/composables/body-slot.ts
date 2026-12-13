/**
 * @file The box collider an actor asks for and the way to rebuild its dynamic body, shared by
 * `useBoxCollider()` and `useDynamicBody()` so both call orders end with one dynamic body.
 */
import { onDestroy, onDisable, onEnable } from "#gwen/actor";
import { BodyLifecycle } from "@gwenjs/physics-core";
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
  /**
   * True while the fixed body of `useBoxCollider()` is the body of the actor. `useDynamicBody()`
   * takes it over and clears the flag, so only one lifecycle follows the pool.
   */
  ownsFixedBody: boolean;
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
  const created: BodySlot = { box: undefined, rebuild: undefined, ownsFixedBody: false };
  const world = ofWorld;
  world.set(entityId, created);
  onDestroy(() => void world.delete(entityId));
  return created;
}

/**
 * Ties a body to the life of a pooled actor: a release (`onDisable`) removes it from the world and
 * an acquire (`onEnable`) puts it back at the pose of the actor's transform, after `onReset` has
 * run. `disable()` and `enable()` do nothing on a body that is already in that state, so a
 * reuse that fails halfway, which runs `onDisable` again, is safe. A body the user disabled is
 * enabled again by the next acquire: it is a new life.
 *
 * @param lifecycle - The lifecycle of the body.
 * @param follows - Asked at each release and acquire; false skips the body. Default: always.
 */
export function followPoolLife(
  lifecycle: BodyLifecycle,
  follows: () => boolean = () => true,
): void {
  onDisable(() => {
    if (follows()) lifecycle.disable();
  });
  onEnable(() => {
    if (follows()) lifecycle.enable();
  });
}

/**
 * A fixed body that follows the life of a pooled actor: `addCollider` runs after the body is added,
 * now and on each acquire.
 *
 * @param physics - The physics service of the engine.
 * @param entityId - Entity of the actor.
 * @param addCollider - Adds the collider to the new body.
 * @param follows - See {@link followPoolLife}.
 * @returns The handle of the first body.
 */
export function addPooledFixedBody(
  physics: Physics2DAPI,
  entityId: EntityId,
  addCollider: () => void,
  follows?: () => boolean,
): number {
  let handle = 0;
  followPoolLife(
    new BodyLifecycle(
      () => {
        handle = physics.addRigidBody(entityId, "fixed");
        addCollider();
      },
      () => physics.removeBody(entityId),
    ),
    follows,
  );
  return handle;
}
