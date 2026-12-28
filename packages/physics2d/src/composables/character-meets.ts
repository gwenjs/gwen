/** @file `onMeet` of the 2D character: how its list reads. */
import type { GwenEngine } from "#gwen/core";
import {
  createMeets as createMemory,
  getColliderGroup,
  type Contact2D,
} from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";

import type { P2State } from "../plugin/plugin-context";

/** `u32::MAX`: a collider with no id. */
const NONE = 0xffff_ffff;
/** The bytes of one entry: slot, collider id, own id, normal, `touched`. */
const ENTRY = 24;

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
export const createMeets = (st: P2State) => createMemory(st, ENTRY, contactOf);
