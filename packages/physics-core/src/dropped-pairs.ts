/** The pairs whose `started` the dispatch dropped: their `stopped` is dropped too. */

import type { EntityId } from "@gwenjs/schema";

export interface DroppedPairs {
  add(a: EntityId, b: EntityId): void;
  /** `true`, once per `add`: the `stopped` of a pair whose `started` was dropped. */
  take(a: EntityId, b: EntityId): boolean;
  forget(entity: EntityId): void;
}

export function createDroppedPairs(): DroppedPairs {
  const counts = new Map<EntityId, Map<EntityId, number>>();
  return {
    add(a, b) {
      const [low, high] = a < b ? [a, b] : [b, a];
      const row = counts.get(low) ?? new Map<EntityId, number>();
      counts.set(low, row);
      row.set(high, (row.get(high) ?? 0) + 1);
    },
    take(a, b) {
      if (counts.size === 0) return false;
      const [low, high] = a < b ? [a, b] : [b, a];
      const row = counts.get(low);
      const count = row?.get(high) ?? 0;
      if (row === undefined || count === 0) return false;
      if (count === 1) row.delete(high);
      else row.set(high, count - 1);
      if (row.size === 0) counts.delete(low);
      return true;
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
