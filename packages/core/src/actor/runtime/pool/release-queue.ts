import type { EntityId } from "../../../engine/engine-api";
import { createEntityId, entityIndex } from "../../../types/entity";
import { uncheckedAt } from "@gwenjs/kit";

/** Marks a cancelled slot in the fill buffer. No real id has this index and generation. */
export const RELEASE_CANCELLED = createEntityId(0xffffffff, 0xffffffff);

/** Flag of a slot with an id in the fill buffer. */
const FILL = 1;
/** Flag of a slot with an id in the batch being drained. A cancel clears it. */
const DRAIN = 2;
/** Flag of a queued id that `useSelf()` asked. */
const SELF = 4;

/**
 * Deferred releases. Two id buffers swap on flush so a release() inside a
 * callback lands in the other buffer and waits for the next flush.
 * Dedup is a per-slot byte and a queue position, allocated once `maxEntities`
 * is known. A recycled generation replaces the queued id in that slot.
 *
 * @internal
 */
export class DeferredReleaseQueue {
  private readonly _bufA: EntityId[];
  private readonly _bufB: EntityId[];
  private _fill: EntityId[];
  private _drain: EntityId[];
  private _fillCount = 0;
  private _flags: Uint8Array | null = null;
  private _pos: Int32Array | null = null;

  constructor(capacity: number) {
    this._bufA = new Array(capacity);
    this._bufB = new Array(capacity);
    this._fill = this._bufA;
    this._drain = this._bufB;
  }

  bind(maxEntities: number): void {
    this._flags = new Uint8Array(maxEntities);
    this._pos = new Int32Array(maxEntities);
    this._pos.fill(-1);
  }

  enqueue(id: EntityId): boolean {
    const flags = this._flags;
    const pos = this._pos;
    if (!flags || !pos) return false;
    const index = entityIndex(id);
    if (index >= flags.length) return false;
    const state = flags[index] ?? 0;
    if ((state & FILL) !== 0) {
      const at = pos[index] ?? -1;
      if (at < 0 || at >= this._fillCount) return false;
      const queued = this._fill[at];
      if (queued === id) return false;
      if (queued !== undefined && entityIndex(queued) === index) {
        this._fill[at] = id;
        return true;
      }
      return false;
    }
    flags[index] = state | FILL;
    pos[index] = this._fillCount;
    this._fill[this._fillCount] = id;
    this._fillCount += 1;
    return true;
  }

  /** `useSelf()` asked the id queued in the slot of `id`: {@link reset} hands it back. */
  mark(id: EntityId): void {
    const index = entityIndex(id);
    const state = this._flags?.[index] ?? 0;
    if (this._flags && (state & FILL) !== 0) this._flags[index] = state | SELF;
  }

  /** Drops the slot of `id` from both buffers: its life has ended. */
  cancel(id: EntityId): void {
    const flags = this._flags;
    const pos = this._pos;
    if (!flags || !pos) return;
    const index = entityIndex(id);
    if (index >= flags.length) return;
    const state = flags[index] ?? 0;
    // A drained id of this slot with another generation is dead: it is dropped too.
    flags[index] = state & ~DRAIN;
    const at = pos[index] ?? -1;
    if ((state & FILL) === 0 || at < 0 || at >= this._fillCount) return;
    if (this._fill[at] !== id) return;
    this._fill[at] = RELEASE_CANCELLED;
    flags[index] = 0;
    pos[index] = -1;
  }

  /**
   * Swap buffers, move the dedup flags to the drained batch, then call `releaseFn` for each id not
   * cancelled since.
   * A release() from inside `releaseFn` is processed on the next flush.
   * Each id runs in its own `try`: a throw goes to `onFailure` with that id, and the batch drains
   * unless `onFailure` throws.
   */
  flush(
    releaseFn: (id: EntityId) => void,
    onFailure: (error: unknown, id: EntityId) => void,
  ): void {
    if (this._fillCount === 0) return;
    const flags = this._flags;
    const draining = this._fill;
    const count = this._fillCount;
    this._fill = this._drain;
    this._drain = draining;
    this._fillCount = 0;
    if (flags) {
      const pos = this._pos;
      for (let i = 0; i < count; i += 1) {
        const id = uncheckedAt(draining, i);
        if (id === RELEASE_CANCELLED) continue;
        const index = entityIndex(id);
        flags[index] = DRAIN;
        if (pos) pos[index] = -1;
      }
    }
    for (let i = 0; i < count; i += 1) {
      const id = uncheckedAt(draining, i);
      if (id === RELEASE_CANCELLED) continue;
      if (flags) {
        const index = entityIndex(id);
        const state = flags[index] ?? 0;
        if ((state & DRAIN) === 0) continue;
        flags[index] = state & ~DRAIN;
      }
      try {
        releaseFn(id);
      } catch (error) {
        onFailure(error, id);
      }
    }
  }

  /** Empties the queue. Returns the marked ids still waiting for a flush. */
  reset(): EntityId[] {
    const marked = this._fill
      .slice(0, this._fillCount)
      .filter((id) => ((this._flags?.[entityIndex(id)] ?? 0) & SELF) !== 0);
    this._fillCount = 0;
    this._flags?.fill(0);
    this._pos?.fill(-1);
    return marked;
  }
}
