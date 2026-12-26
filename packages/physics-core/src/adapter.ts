/**
 * Backend contract a dimension package implements for {@link createPhysicsPlugin}.
 */

import type { EntityId } from "@gwenjs/schema";
import type { CollisionEventLayout } from "./events.js";
import type { CollisionContact, Dim } from "./types.js";

/**
 * One dimension's physics backend.
 *
 * The shared plugin owns the engine hooks. The adapter owns the simulation.
 *
 * @typeParam D - Physics dimension.
 * @typeParam Api - Value stored with `engine.provide` under the plugin's service key.
 */
export interface PhysicsAdapter<D extends Dim, Api> {
  /** Dimension this adapter simulates. */
  readonly dim: D;

  /** Value stored under the plugin's service key. */
  readonly api: Api;

  /** Byte layout of the buffer `eventView` returns. */
  readonly eventLayout: CollisionEventLayout;

  /**
   * Advance the simulation by `dt` seconds.
   * The plugin calls this only when `dt > 0`.
   *
   * @param dt - Frame delta in seconds. Greater than 0.
   */
  step(dt: number): void;

  /**
   * Packed events from the last `step`.
   * The plugin decodes this on `engine:update`.
   * `undefined`, or a count of 0, emits nothing.
   *
   * @returns The buffer and its event count, or `undefined` when this frame has no buffer.
   */
  eventView(): { readonly view: DataView; readonly count: number } | undefined;

  /**
   * Entity that owns a body slot.
   *
   * @param slot - Body slot in the event buffer.
   * @param removed - The collider of this side was removed: name the owner it had, never a later one.
   * @param ended - The pair ended: an owner changed since the step is named by the one it had then.
   * @returns The entity, or `undefined` when the slot has no owner.
   */
  resolveEntity(slot: number, removed?: boolean, ended?: boolean): EntityId | undefined;

  /**
   * Owner the slot had at the last step. It names the pair of an undelivered `started`.
   *
   * @param slot - Body slot in the event buffer.
   */
  steppedEntity?(slot: number): EntityId | undefined;

  /**
   * Sensor id for one collider, or `undefined` when that collider is not a sensor.
   *
   * @param slot - Body slot that owns the collider.
   * @param reportedId - Collider id from the event, or `undefined` when the event left it out.
   * @returns The sensor id to count, or `undefined` to ignore the collider.
   */
  resolveSensorId(slot: number, reportedId: number | undefined): number | undefined;

  /**
   * An entity was destroyed.
   *
   * @param entityId - Entity that is gone.
   */
  onEntityDestroy(entityId: EntityId): void;

  /** Release backend resources. The plugin calls this once from `teardown`. */
  dispose(): void;

  /**
   * Start of an `engine:before-update`.
   * The plugin calls this on every frame, before it decides whether to `step`.
   *
   * @param dt - Frame delta in seconds. It may be 0, negative or NaN.
   */
  beginFrame?(dt: number): void;

  /**
   * Contacts of one frame, after the sensor transitions, `physics:collision` and `onContact`.
   * The plugin does not call this when `eventView` is missing, its count is 0,
   * or the resolved contact list is empty.
   * An adapter that has it makes the plugin build the list at each such frame.
   *
   * @param contacts - Resolved contacts. Never empty when this method runs.
   */
  onContacts?(contacts: ReadonlyArray<CollisionContact>): void;

  /**
   * The lazy form of {@link onContacts}, called at the same moment: no list is built for it.
   *
   * @param read - Builds the list of this frame at its first call, or takes the one another
   *   consumer had, and returns that same list after. Drop it at the next `eventView`.
   */
  onContactsLazy?(read: () => ReadonlyArray<CollisionContact>): void;
}
