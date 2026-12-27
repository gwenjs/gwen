/** @file `onMeet` of the 2D character: who a `move()` met, and which of them are new. */
import type { GwenEngine } from "#gwen/core";
import { getColliderGroup, ownerOf, ownsBody, type Contact2D } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

import type { P2State } from "../plugin/plugin-context";

/** `u32::MAX`: a collider with no id. */
const NONE = 0xffff_ffff;
/** The most entries of the list, and the bytes of one: slot, collider id, own id, normal, `touched`. */
const ROOM = 16;
const ENTRY = 24;

export type MeetListener = (other: EntityId, contact: Contact2D) => void;

interface Meeting {
  readonly other: EntityId;
  readonly contact: Contact2D;
}

const idOf = (word: number): number | undefined => (word === NONE ? undefined : word);

/** A new object, so a callback can keep it. Read from the entry at `base`. */
function contactOf(engine: GwenEngine, view: DataView, base: number, other: EntityId): Contact2D {
  const otherCollider = idOf(view.getUint32(base + 4, true));
  return {
    self: idOf(view.getUint32(base + 8, true)),
    otherCollider,
    normalX: view.getFloat32(base + 12, true),
    normalY: view.getFloat32(base + 16, true),
    // Read now: a callback may destroy the other one, or stop the engine, before this is read.
    otherGroup: getColliderGroup(engine, other, otherCollider),
  };
}

/** The callbacks of one hero, and the entities they were told. */
export function createMeets(st: P2State) {
  // Copied at each add: a walk keeps the list it started with.
  let listeners: readonly MeetListener[] = [];
  // Told, and in the list of every move since, the moves made in a callback aside.
  const told: EntityId[] = [];
  // The entity of each entry of the last list. Made once: a move with nothing new allocates nothing.
  const listed = Array.from({ length: ROOM }, (): EntityId | undefined => undefined);
  // A callback that makes the hero forget stops the meetings after it. One that takes its body
  // stops the callbacks after it too.
  let forgets = 0;
  let losses = 0;
  // A `tell()` runs. A `move()` of a callback forgets nobody, or two walls would tell for ever.
  let telling = false;

  function tell(fresh: readonly Meeting[]): void {
    const walked = listeners;
    const [forgot, lost, nested] = [forgets, losses, telling];
    telling = true;
    try {
      for (const { other, contact } of fresh) {
        if (forgets !== forgot) return;
        // A `move()` in a callback may have told it. One a callback destroyed has no body left.
        if (told.includes(other) || !ownsBody(st, other)) continue;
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
    add(call: MeetListener): void {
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
      let fresh: Meeting[] | undefined;
      for (let index = 0; index < ROOM; index += 1) {
        const base = at + index * ENTRY;
        const other = index < count ? ownerOf(st, view.getUint32(base, true)) : undefined;
        listed[index] = other;
        // `touched` 0 alone tells nothing.
        if (other === undefined || view.getUint32(base + 20, true) === 0) continue;
        if (told.includes(other)) continue;
        (fresh ??= []).push({ other, contact: contactOf(engine, view, base, other) });
      }
      // Who left the list is forgotten. A parting seen in a callback waits for the next `move()`.
      if (!telling) {
        let kept = 0;
        for (const other of told) if (listed.includes(other)) told[kept++] = other;
        told.length = kept;
      }
      if (fresh !== undefined) tell(fresh);
    },
  };
}
