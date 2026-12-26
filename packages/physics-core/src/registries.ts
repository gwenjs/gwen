/**
 * Per-engine contact callbacks.
 * Each engine's list dies with that engine's `stop()`.
 * A removal during `emit` waits until the outermost `emit` returns.
 * The entry stays in `entries` for that walk. Outside `emit` it drops at once.
 * `clearEngineContacts` and `stop()` empty the list at once, even during a walk.
 */

import { createEngineLocal, useEngine } from "#gwen/core";
import { tryUseEntityId } from "#gwen/actor";
import type { EngineLocal, EntityId, GwenPluginEngine } from "@gwenjs/schema";
import type { CollisionContact } from "./types.js";

/** Well-known foot sensor id shared by both dimensions. */
export const SENSOR_ID_FOOT = 0xf007;

interface ContactEntry {
  readonly cb: (contact: CollisionContact) => void;
  readonly entityId: EntityId | undefined;
}

/** Callbacks stored for one engine. `emit` runs them. */
export interface ContactRegistry {
  readonly entries: ContactEntry[];
  emit(contact: CollisionContact): void;
  /**
   * Drop every entry whose `entityId` equals `entityId`.
   * During `emit` those entries stay until the outermost `emit` returns.
   *
   * @param entityId - Entity whose callbacks should leave the list.
   */
  removeEntity(entityId: EntityId): void;
}

interface Contacts extends ContactRegistry {
  /** Runs `apply` now, or after the outermost `emit` returns. */
  later(apply: () => void): void;
}

function dropEntityFrom(entries: ContactEntry[], entityId: EntityId): void {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry !== undefined && entry.entityId === entityId) entries.splice(index, 1);
  }
}

/**
 * An engine local that calls `createEngineLocal` on its first use, not when this module loads:
 * a test may mock `@gwenjs/core` with no `createEngineLocal`. One local per call, as before.
 */
function lazyEngineLocal<T>(init: () => T, dispose: (value: T) => void): EngineLocal<T> {
  let local: EngineLocal<T> | undefined;
  const real = (): EngineLocal<T> => (local ??= createEngineLocal(init, dispose));
  return {
    get: (engine) => real().get(engine),
    peek: (engine) => real().peek(engine),
    use: () => real().use(),
  };
}

/** Drop contact callbacks that belong to `engine`. */
export function clearEngineContacts(engine: GwenPluginEngine): void {
  const contacts = contactLocals.peek(engine);
  if (contacts !== undefined) contacts.entries.length = 0;
}

const contactLocals = lazyEngineLocal<Contacts>(
  () => {
    const entries: ContactEntry[] = [];
    const pending: Array<() => void> = [];
    let depth = 0;
    const later = (apply: () => void): void => {
      if (depth > 0) pending.push(apply);
      else apply();
    };
    return {
      entries,
      later,
      emit(contact: CollisionContact): void {
        depth += 1;
        try {
          for (const entry of entries) {
            if (
              entry.entityId !== undefined &&
              entry.entityId !== contact.entityA &&
              entry.entityId !== contact.entityB
            ) {
              continue;
            }
            entry.cb(contact);
          }
        } finally {
          depth -= 1;
          if (depth === 0) for (const apply of pending.splice(0)) apply();
        }
      },
      removeEntity(entityId: EntityId): void {
        later(() => {
          dropEntityFrom(entries, entityId);
        });
      },
    };
  },
  (registry) => {
    registry.entries.length = 0;
  },
);

/** The contact list for each engine. The same value is returned on every call. */
export function createContactRegistry(): EngineLocal<ContactRegistry> {
  return contactLocals;
}

/**
 * Subscribe to contacts on the current engine.
 * `entityId` limits the callback to contacts that include that entity.
 * Without `entityId`, inside an actor, the callback is bound to that actor; elsewhere it receives every contact.
 * The returned function drops this callback. During `emit` that drop waits until the outermost `emit` returns.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 */
export function onContact(
  cb: (contact: CollisionContact) => void,
  entityId?: EntityId,
): () => void {
  const engine = useEngine("onContact");
  const registry = contactLocals.get(engine);
  const entry: ContactEntry = { cb, entityId: entityId ?? tryUseEntityId() };
  registry.entries.push(entry);
  return () => {
    registry.later(() => {
      const index = registry.entries.indexOf(entry);
      if (index >= 0) registry.entries.splice(index, 1);
    });
  };
}
