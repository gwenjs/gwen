/** @file Who a `move()` of a character met, and which of them are new: `onMeet` in 2D and 3D. */
import type { GwenEngine } from "#gwen/core";
import type { EntityId } from "@gwenjs/schema";

import { ownerOf, ownsBody, type BodyOwnership } from "./ownership.js";
const ROOM = 16;

/** The callbacks of one character, and who they were told. A list has 16 entries of `size` bytes:
 * the entity slot first and `touched` last. `contactOf` reads the entry at `base`. */
export function createMeets<Contact>(
  ownership: BodyOwnership,
  size: number,
  contactOf: (engine: GwenEngine, view: DataView, base: number, other: EntityId) => Contact,
) {
  type Listener = (other: EntityId, contact: Contact) => void;
  // Copied at each add: a walk keeps the list it started with.
  let listeners: readonly Listener[] = [];
  // Told, and in the list of every move since, the moves made in a callback aside.
  const told: EntityId[] = [];
  // The entity of each entry of the last list. Made once: a move with nothing new allocates nothing.
  const listed = Array.from({ length: ROOM }, (): EntityId | undefined => undefined);
  // A forget in a callback stops the meetings after it. A lost body stops the callbacks too.
  let forgets = 0;
  let losses = 0;
  // A `tell()` runs. A `move()` of a callback forgets nobody, or two walls would tell for ever.
  let telling = false;

  function tell(fresh: readonly { other: EntityId; contact: Contact }[]): void {
    const walked = listeners;
    const [forgot, lost, nested] = [forgets, losses, telling];
    telling = true;
    try {
      for (const { other, contact } of fresh) {
        if (forgets !== forgot) return;
        // A `move()` in a callback may have told it. One a callback destroyed has no body left.
        if (told.includes(other) || !ownsBody(ownership, other)) continue;
        // Before the calls: one that throws does not have it told again.
        told.push(other);
        for (const call of walked) {
          if (losses !== lost) return;
          call(other, contact);
        }
      }
    } finally {
      telling = nested;
    }
  }

  return {
    get listening(): boolean {
      return listeners.length > 0;
    },
    add(call: Listener): void {
      listeners = [...listeners, call];
    },
    /** `lost`: the body left, and not only the place. */
    forget(lost: boolean): void {
      told.length = 0;
      forgets += 1;
      if (lost) losses += 1;
    },
    /** Reads the whole list of `count` entries at `at` before the first call, then calls. */
    hear(engine: GwenEngine, view: DataView, at: number, count: number): void {
      let fresh: { other: EntityId; contact: Contact }[] | undefined;
      for (let index = 0; index < ROOM; index += 1) {
        const base = at + index * size;
        const other = index < count ? ownerOf(ownership, view.getUint32(base, true)) : undefined;
        listed[index] = other;
        // `touched` 0 alone tells nothing.
        if (other === undefined || view.getUint32(base + size - 4, true) === 0) continue;
        if (told.includes(other)) continue;
        (fresh ??= []).push({ other, contact: contactOf(engine, view, base, other) });
      }
      // Who left the list is forgotten, but in a callback.
      if (!telling) {
        let kept = 0;
        for (const other of told) if (listed.includes(other)) told[kept++] = other;
        told.length = kept;
      }
      if (fresh !== undefined) tell(fresh);
    },
  };
}
