/** `onContact`, `onContactEnd`, `onAnyContact` and the one contact object of each engine. */

import { onDisable, onEnable, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
import { GwenError, type EntityId } from "@gwenjs/schema";
import * as ContactCodes from "./contact-codes.generated.js";
import { touchTables, type PooledEvent, type Touches } from "./touches.js";
import type { Contact3D } from "./types.js";

type AnyListener = (a: EntityId, b: EntityId, contact: Contact3D) => void;
type OwnListener = (other: EntityId, contact: Contact3D) => void;
type EndListener = (other: EntityId) => void;
type ContactFields = { -readonly [K in keyof Contact3D]: Contact3D[K] };

/** One subscription. `off`: removed, or its actor is released. */
interface Subscription<F> {
  readonly call: F;
  off: boolean;
}

/** By entity. A list is copied at each change. */
type Rows<F> = Map<EntityId, readonly Subscription<F>[]>;

function createContacts(groups: Touches["groups"]) {
  // Copied at each change: a walk keeps the list it started with.
  let any: readonly Subscription<AnyListener>[] = [];
  const starts: Rows<OwnListener> = new Map();
  const ends: Rows<EndListener> = new Map();
  // The entity of `otherCollider`.
  let other: EntityId | undefined;
  const fields: ContactFields = {
    self: undefined,
    otherCollider: undefined,
    normalX: 0,
    normalY: 0,
    normalZ: 0,
    // Looked up at each read: a callback sees what an earlier one of the pair changed.
    get otherGroup() {
      const { otherCollider } = fields;
      if (other === undefined || otherCollider === undefined) return undefined;
      return groups.get(other)?.[otherCollider];
    },
  };
  let contact: Contact3D = fields;
  // Dev only: the fields are read through getters, closed outside a callback. `onAnyContact` has
  // its own object, so a kept one names the composable that gave it.
  let anyContact: Contact3D = fields;
  let open = false;
  if (__GWEN_DEV__) {
    const closed = (composable: "onContact" | "onAnyContact"): Contact3D => {
      const read = (): ContactFields => {
        if (open) return fields;
        throw new GwenError(
          ContactCodes.CONTACT_EXPIRED,
          "A contact was read after its callback.",
          {
            composable,
            hint: __GWEN_DEV__ ? "Copy the fields you keep inside the callback." : undefined,
          },
        );
      };
      return {
        get self() {
          return read().self;
        },
        get otherCollider() {
          return read().otherCollider;
        },
        get normalX() {
          return read().normalX;
        },
        get normalY() {
          return read().normalY;
        },
        get normalZ() {
          return read().normalZ;
        },
        get otherGroup() {
          return read().otherGroup;
        },
      };
    };
    contact = closed("onContact");
    anyContact = closed("onAnyContact");
  }

  /** The other side of the pair: the colliders change places and the normal turns. No `-0`. */
  function turn(to: EntityId): void {
    other = to;
    const { self } = fields;
    fields.self = fields.otherCollider;
    fields.otherCollider = self;
    fields.normalX = 0 - fields.normalX;
    fields.normalY = 0 - fields.normalY;
    fields.normalZ = 0 - fields.normalZ;
  }

  function start(walked: readonly Subscription<OwnListener>[], other: EntityId): void {
    for (const { off, call } of walked) if (!off) call(other, contact);
  }

  function end(own: EntityId, other: EntityId): void {
    const walked = ends.get(own);
    if (walked === undefined) return;
    for (const { off, call } of walked) if (!off) call(other);
  }

  return {
    starts,
    ends,
    addAny(call: AnyListener): () => void {
      const added = { call, off: false };
      any = [...any, added];
      return () => {
        added.off = true;
        any = any.filter((kept) => kept !== added);
      };
    },
    /** Calls for the first `count` records of a step. A sensor pair calls nothing. */
    hear(records: readonly PooledEvent[], count: number): void {
      for (let index = 0; index < count; index += 1) {
        const record = records[index];
        if (record === undefined || record.sensor) continue;
        const { entityA: a, entityB: b, normal } = record;
        if (a === undefined || b === undefined) continue;
        if (!record.started) {
          end(a, b);
          end(b, a);
          continue;
        }
        fields.self = record.aColliderId;
        fields.otherCollider = record.bColliderId;
        // The record gives the normal from A to B. `0 -` turns it toward `a`, with no `-0`.
        fields.normalX = 0 - (normal?.x ?? 0);
        fields.normalY = 0 - (normal?.y ?? 0);
        fields.normalZ = 0 - (normal?.z ?? 0);
        if (__GWEN_DEV__) open = true;
        try {
          other = b;
          const ofA = starts.get(a);
          if (ofA !== undefined) start(ofA, b);
          const ofB = starts.get(b);
          if (ofB !== undefined) {
            turn(a);
            start(ofB, a);
            turn(b);
          }
          for (const listener of any)
            if (!listener.off) listener.call(a, b, __GWEN_DEV__ ? anyContact : contact);
        } finally {
          if (__GWEN_DEV__) open = false;
        }
      }
    },
  };
}

export type Contacts = ReturnType<typeof createContacts>;

/** Made by the first subscriber: a game with none ships none of this file. */
function contactsOf(composable: string): Contacts {
  const touches = touchTables().get(useEngine(composable));
  return (touches.slot.contacts ??= createContacts(touches.groups));
}

/**
 * Calls `cb` for each contact of the engine that starts, once per collider pair. A sensor pair
 * starts none. `contact` is one object, valid during the call: copy what you keep.
 *
 * The returned function removes `cb`, and so does the end of the system, scene or actor that
 * subscribed. A callback added during a contact hears from the next one.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 */
export function onAnyContact(
  cb: (a: EntityId, b: EntityId, contact: Contact3D) => void,
): () => void {
  const off = contactsOf("onAnyContact").addAny(cb);
  getCurrentScope()?.onCleanup(off);
  return off;
}

/** Adds `call` to the list of this actor, for the life of the actor or of the state that made it. */
function ofActor<F>(rows: Rows<F>, entityId: EntityId, call: F): void {
  const added = { call, off: false };
  rows.set(entityId, [...(rows.get(entityId) ?? []), added]);
  const scope = getCurrentScope();
  // Muted in the pool. Not in the `enter` of a `useStates()` state, the one scope whose parent is
  // an actor: that scope ends before the actor sleeps, and removes the subscription.
  if (scope?.parent?.meta.type !== "actor") {
    onDisable(() => {
      added.off = true;
    });
    onEnable(() => {
      added.off = false;
    });
  }
  // The scope of a `useStates()` state ends with it, the one of the factory with the actor.
  scope?.onCleanup(() => {
    added.off = true;
    const kept = rows.get(entityId)?.filter((other) => other !== added);
    if (kept?.length) rows.set(entityId, kept);
    else rows.delete(entityId);
  });
}

/**
 * Calls `cb` for each solid collider pair of this actor that starts, with the other entity.
 * `contact` has the fields of {@link onAnyContact}, seen from this actor: `self` is its collider
 * and the normal points toward it. A sensor pair calls `onEnter`, never `cb`. A released actor hears
 * nothing until its next life. Made in the `enter` of a `useStates()` state, `cb` is removed when
 * the state ends.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` outside an actor factory: a system or a
 * scene has no contact of its own.
 */
export function onContact(cb: (other: EntityId, contact: Contact3D) => void): void {
  const entityId = useEntityId("onContact: use onAnyContact");
  ofActor(contactsOf("onContact").starts, entityId, cb);
}

/**
 * Calls `cb` for each solid collider pair of this actor that ends, with the other entity, dead or
 * alive. A released actor hears nothing until its next life. Made in the `enter` of a `useStates()`
 * state, `cb` is removed when the state ends: a contact that ends in a later state does not call it.
 * Subscribe in the factory to hear it.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` outside an actor factory: a system or a
 * scene has no contact of its own.
 */
export function onContactEnd(cb: (other: EntityId) => void): void {
  const entityId = useEntityId("onContactEnd: use onAnyContact");
  ofActor(contactsOf("onContactEnd").ends, entityId, cb);
}
