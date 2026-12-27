/** Who touches whom, per engine, and each sensor count: the dispatch writes, then calls. */

import { createEngineLocal, type GwenEngine } from "#gwen/core";
import type { EngineLocal, EntityId } from "@gwenjs/schema";
import type { PhysicsGroup } from "./collision-groups.js";
import type { Contacts } from "./contacts.js";
import type { InternalCollisionEvent } from "./events.js";
import type { SensorState } from "./types.js";

/** A pool entry of the dispatch. A kept contact has its two entities written on it. */
export type PooledEvent = InternalCollisionEvent & { entityA?: EntityId; entityB?: EntityId };

/**
 * The sensor counts of one engine, as an adapter reads and writes them. The same object stays
 * current after each `engine:update`. A pair never written reads as count 0, inactive.
 * `set` and `update` emit nothing.
 */
export interface PhysicsSensorTracker {
  /** A new object with the stored count and active flag of one entity and sensor id. */
  read(entityId: EntityId, sensorId: number): SensorState;
  /** Stores `state` as given, even when its `contactCount` and `isActive` disagree. */
  set(entityId: EntityId, sensorId: number, state: SensorState): void;
  /**
   * Counts one overlap as the dispatch does: a start adds 1, an end takes 1 away and stops at 0.
   * Then `isActive` is `contactCount > 0`.
   */
  update(entityId: EntityId, sensorId: number, started: boolean): void;
}

type Listener = (other: EntityId) => void;

/** One collider of an actor: what touches it, and who listens. */
export interface Touch {
  /** False once removed, released or despawned: then 0 and no call. */
  readonly live: () => boolean;
  /** One entry per collider pair: the other entity, or the slot of a tilemap chunk. */
  readonly others: (EntityId | number)[];
  /** The distinct entities of `others`, and its numbers. */
  bodies: number;
  chunks: number;
  readonly enter: Listener[];
  readonly exit: Listener[];
}

function rowOf<T>(rows: Map<EntityId, T[]>, entityId: EntityId): T[] {
  const row = rows.get(entityId) ?? [];
  rows.set(entityId, row);
  return row;
}

function createTouches() {
  const rows = new Map<EntityId, Touch[]>();
  // By entity, then sensor id. It lives as long as the entity: no actor life drops it.
  const counts = new Map<EntityId, SensorState[]>();
  // By entity, then collider id: what `contact.otherGroup` reads. It lives as `counts`.
  const groups = new Map<EntityId, (PhysicsGroup | undefined)[]>();
  const sensors = {
    read: (entityId: EntityId, sensorId: number): SensorState => ({
      contactCount: 0,
      isActive: false,
      ...counts.get(entityId)?.[sensorId],
    }),
    set(entityId: EntityId, sensorId: number, { contactCount, isActive }: SensorState): void {
      rowOf(counts, entityId)[sensorId] = { contactCount, isActive };
    },
    /**
     * The stored state when `isActive` flips: the next event writes it again, so copy it to keep
     * it. With no flip, a kept count is written in place and nothing is returned.
     */
    update(entityId: EntityId, sensorId: number, started: boolean): SensorState | undefined {
      // An end with no count kept stores nothing.
      if (!started && counts.get(entityId)?.[sensorId] === undefined) return;
      const state = (rowOf(counts, entityId)[sensorId] ??= { contactCount: 0, isActive: false });
      if (started) state.contactCount += 1;
      else if (state.contactCount > 0) state.contactCount -= 1;
      const isActive = state.contactCount > 0;
      if (isActive === state.isActive) return;
      state.isActive = isActive;
      return state;
    },
  };
  const touched: Touch[] = [];
  const whom: EntityId[] = [];
  const called: Listener[][] = [];
  let queued = 0;
  // Filled by the first `onContact`, `onContactEnd` or `onAnyContact`.
  const slot: { contacts?: Contacts } = {};
  return {
    slot,
    counts,
    sensors,
    groups,
    /**
     * Call at each add, with or without a group: a used id keeps no old one. With no
     * `colliderId`, the entity has no collider left.
     */
    group(entityId: EntityId, colliderId?: number, group?: PhysicsGroup): void {
      if (colliderId === undefined) groups.delete(entityId);
      else rowOf(groups, entityId)[colliderId] = group;
    },
    open(entityId: EntityId, colliderId: number, live: () => boolean): Touch {
      const touch: Touch = { live, others: [], bodies: 0, chunks: 0, enter: [], exit: [] };
      return (rowOf(rows, entityId)[colliderId] = touch);
    },
    forget: (entityId: EntityId) => rows.delete(entityId),
    /** Starts a dispatch: a call that a throw left is dropped. */
    begin: () => void (queued = 0),
    /** One collider pair with `other` starts or ends. An end with no start kept does nothing. */
    note(
      entityId: EntityId,
      colliderId: number | undefined,
      other: EntityId | number,
      start: boolean,
    ): void {
      // An event with no collider id finds nothing at -1.
      const touch = rows.get(entityId)?.[colliderId ?? -1];
      if (touch === undefined) return;
      const { others } = touch;
      const index = others.indexOf(other);
      if (start) others.push(other);
      else if (index < 0) return;
      // The last one takes its place: no array is made.
      else others.copyWithin(index, -1).pop();
      // Only the first pair of `other` and its last one say something.
      if (start ? index >= 0 : others.indexOf(other) >= 0) return;
      const step = start ? 1 : -1;
      if (typeof other === "number") return void (touch.chunks += step);
      touch.bodies += step;
      touched[queued] = touch;
      whom[queued] = other;
      called[queued++] = start ? touch.enter : touch.exit;
    },
    /** The contact calls of the step, then the `onEnter` / `onExit` ones. */
    flush(records: readonly PooledEvent[], count: number): void {
      slot.contacts?.hear(records, count);
      for (let index = 0; index < queued; index += 1) {
        const touch = touched[index];
        const other = whom[index];
        // Asked once: a listener that ends the collider does not stop the next ones.
        if (other === undefined || !touch?.live()) continue;
        for (const listener of called[index] ?? []) listener(other);
      }
    },
  };
}

export type Touches = ReturnType<typeof createTouches>;

// Made on first use, not when this module loads: a test may mock `@gwenjs/core` without it.
let local: EngineLocal<Touches> | undefined;

export function touchTables(): EngineLocal<Touches> {
  return (local ??= createEngineLocal(createTouches));
}

/**
 * The group a collider of `entityId` has now in `engine`, `undefined` with none. For a dimension
 * that makes a contact of its own: it is its `otherGroup`.
 */
export function getColliderGroup(
  engine: GwenEngine,
  entityId: EntityId,
  colliderId: number | undefined,
): PhysicsGroup | undefined {
  // No collider has the id -1.
  return touchTables().get(engine).groups.get(entityId)?.[colliderId ?? -1];
}
