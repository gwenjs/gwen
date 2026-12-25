/** Who touches each actor collider, per engine: the dispatch writes it, then calls. */

import { createEngineLocal } from "#gwen/core";
import type { EngineLocal, EntityId } from "@gwenjs/schema";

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

/** The last one takes the place: no array is made. */
function takeOut<T>(list: T[], index: number): void {
  const last = list.pop();
  if (index < list.length && last !== undefined) list[index] = last;
}

function createTouches() {
  const rows = new Map<EntityId, Touch[]>();
  /** The calls of one dispatch, in the order of the buffer. */
  const touched: (Touch | undefined)[] = [];
  const whom: EntityId[] = [];
  const called: Listener[][] = [];
  let queued = 0;
  return {
    open(entityId: EntityId, colliderId: number, live: () => boolean): Touch {
      const row = rows.get(entityId) ?? [];
      rows.set(entityId, row);
      return (row[colliderId] = { live, others: [], bodies: 0, chunks: 0, enter: [], exit: [] });
    },
    forget: (entityId: EntityId) => rows.delete(entityId),
    /** Starts a dispatch: a call that a throw left is dropped. */
    begin(): void {
      queued = 0;
    },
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
      else takeOut(others, index);
      // Only the first pair of `other` and its last one say something.
      if (start ? index >= 0 : others.indexOf(other) >= 0) return;
      const step = start ? 1 : -1;
      if (typeof other === "number") return void (touch.chunks += step);
      touch.bodies += step;
      touched[queued] = touch;
      whom[queued] = other;
      called[queued++] = start ? touch.enter : touch.exit;
    },
    /** Runs the listeners of the dispatch. */
    flush(): void {
      for (let index = 0; index < queued; index += 1) {
        const touch = touched[index];
        const other = whom[index];
        touched[index] = undefined;
        // Asked once: a listener that ends the collider does not stop the next ones.
        if (other === undefined || !touch?.live()) continue;
        for (const listener of called[index] ?? []) listener(other);
      }
    },
  };
}

/** The table of one engine. */
export type Touches = ReturnType<typeof createTouches>;

// Made on first use, not when this module loads: a test may mock `@gwenjs/core` without it.
let local: EngineLocal<Touches> | undefined;

/** The table of each engine. `get` makes it, at the first actor collider. */
export function touchTables(): EngineLocal<Touches> {
  return (local ??= createEngineLocal(createTouches));
}
