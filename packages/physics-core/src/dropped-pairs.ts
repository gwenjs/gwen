/** The pairs whose `started` the dispatch dropped: their `stopped` is dropped too. */

import type { EntityId } from "@gwenjs/schema";
import type { InternalCollisionEvent } from "./events.js";

export interface DroppedPairs {
  add(a: EntityId, b: EntityId, event: InternalCollisionEvent): void;
  /** `true`, once per `add`: the `stopped` of a pair whose `started` was dropped. */
  take(a: EntityId, b: EntityId, event: InternalCollisionEvent): boolean;
  forget(entity: EntityId): void;
}

export function createDroppedPairs(): DroppedPairs {
  // By entity pair, lower id first: two collider ids per dropped pair, in the same order.
  const counts = new Map<EntityId, Map<EntityId, (number | undefined)[]>>();
  return {
    add(a, b, { aColliderId, bColliderId }) {
      const [low, high] = a < b ? [a, b] : [b, a];
      const row = counts.get(low) ?? new Map<EntityId, (number | undefined)[]>();
      counts.set(low, row);
      const ids = row.get(high) ?? [];
      row.set(high, ids);
      if (a < b) ids.push(aColliderId, bColliderId);
      else ids.push(bColliderId, aColliderId);
    },
    take(a, b, { aColliderId, bColliderId }) {
      if (counts.size === 0) return false;
      const low = a < b ? a : b;
      const high = a < b ? b : a;
      const row = counts.get(low);
      const ids = row?.get(high);
      if (row === undefined || ids === undefined) return false;
      for (let at = 0; at < ids.length; at += 2) {
        if (ids[at] !== (a < b ? aColliderId : bColliderId)) continue;
        if (ids[at + 1] !== (a < b ? bColliderId : aColliderId)) continue;
        // The last pair takes its place: no array is made.
        ids.copyWithin(at, -2).length -= 2;
        if (ids.length === 0) row.delete(high);
        if (row.size === 0) counts.delete(low);
        return true;
      }
      return false;
    },
    forget(entity) {
      counts.delete(entity);
      for (const [low, row] of counts) {
        row.delete(entity);
        if (row.size === 0) counts.delete(low);
      }
    },
  };
}
