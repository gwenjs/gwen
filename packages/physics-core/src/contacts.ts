/** `onAnyContact`, `onContactEnd` and the one contact object of each engine. */

import { onDestroy, onDisable, onReset, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
import { GwenError, type EntityId } from "@gwenjs/schema";
import * as ContactCodes from "./contact-codes.generated.js";
import { touchTables, type PooledEvent } from "./touches.js";
import type { Contact3D } from "./types.js";

type AnyListener = (a: EntityId, b: EntityId, contact: Contact3D) => void;
type EndListener = (other: EntityId) => void;
type ContactFields = { -readonly [K in keyof Contact3D]: Contact3D[K] };

/** One subscription. `off`: removed, or its actor is released. */
interface Subscription<F> {
  readonly call: F;
  off: boolean;
}

function createContacts() {
  // Copied at each change: a walk keeps the list it started with.
  let any: readonly Subscription<AnyListener>[] = [];
  const ends = new Map<EntityId, readonly Subscription<EndListener>[]>();
  const fields: ContactFields = {
    self: undefined,
    otherCollider: undefined,
    normalX: 0,
    normalY: 0,
    normalZ: 0,
  };
  let contact: Contact3D = fields;
  // Dev only: the fields are read through getters, closed outside a callback.
  let open = false;
  if (__GWEN_DEV__) {
    const read = (): ContactFields => {
      if (open) return fields;
      throw new GwenError(ContactCodes.CONTACT_EXPIRED, "A contact was read after its callback.", {
        composable: "onAnyContact",
        hint: __GWEN_DEV__ ? "Copy the fields you keep inside the callback." : undefined,
      });
    };
    contact = {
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
    };
  }

  function end(own: EntityId, other: EntityId): void {
    const walked = ends.get(own);
    if (walked === undefined) return;
    for (const { off, call } of walked) if (!off) call(other);
  }

  return {
    ends,
    addAny(call: AnyListener): () => void {
      const added = { call, off: false };
      any = [...any, added];
      return () => {
        added.off = true;
        any = any.filter((kept) => kept !== added);
      };
    },
    addEnd(entityId: EntityId, call: EndListener): Subscription<EndListener> {
      const added = { call, off: false };
      ends.set(entityId, [...(ends.get(entityId) ?? []), added]);
      return added;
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
          for (const listener of any) if (!listener.off) listener.call(a, b, contact);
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
  return (touchTables().get(useEngine(composable)).slot.contacts ??= createContacts());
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

/**
 * Calls `cb` for each solid collider pair of this actor that ends, with the other entity, dead or
 * alive. A released actor hears nothing until its next life.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` outside an actor factory: a system or a
 * scene has no contact of its own.
 */
export function onContactEnd(cb: (other: EntityId) => void): void {
  const entityId = useEntityId("onContactEnd: use onAnyContact");
  const contacts = contactsOf("onContactEnd");
  const added = contacts.addEnd(entityId, cb);
  onDisable(() => {
    added.off = true;
  });
  onReset(() => {
    added.off = false;
  });
  onDestroy(() => {
    added.off = true;
    contacts.ends.delete(entityId);
  });
}
