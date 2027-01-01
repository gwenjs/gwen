// packages/camera-core/src/target-reader.ts
/**
 * @file The pose of a follow target, read through the engine transform readers.
 *
 * One tracked ref per target, shared by every consumer of an engine. The reader owns the lifetime
 * of its refs: a clock on `engine:before-update` gives back the ref of a target that no consumer
 * read for two update ticks, whichever phase the consumers read in. A pose is one step behind the
 * target (docs/essentials/engine.md:304); `read` is false until the history is committed and `has`
 * ignores dormancy (docs/essentials/engine.md:294, :298): the reader asks `isEntityDormant` before
 * it reads a pose.
 */

import {
  asFullEngine,
  createEngineLocal,
  isAliveAfterPendingOps,
  isEntityDormant,
} from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import {
  createEntityId,
  type EntityId,
  type TransformReader2D,
  type TransformReader3D,
  type TransformRef2D,
  type TransformRef3D,
  type TransformSample2D,
  type TransformSample3D,
} from "@gwenjs/schema";

/**
 * What a read found.
 *
 * - `Ok`: the pose was written into `out`.
 * - `Pending`: the history of the target is not committed yet, or its create waits for the close
 *   of a chunk loop; `out` is untouched.
 * - `NoTransform`: the target is alive and has no transform of the wanted kind.
 * - `Gone`: the target is destroyed, or its slot was recycled for another entity.
 * - `Dormant`: the target is a pooled actor that its pool released; `out` is untouched. It wins
 *   over `NoTransform`, and the slot reads `Ok` again once the pool acquires it.
 */
export const CameraTargetStatus = {
  Ok: 0,
  Pending: 1,
  NoTransform: 2,
  Gone: 3,
  Dormant: 4,
} as const;
export type CameraTargetStatus = (typeof CameraTargetStatus)[keyof typeof CameraTargetStatus];

/**
 * Reads the pose of an entity by `index` and `generation` (the two lanes of
 * `unpackEntityId(id)`), into a sample the caller owns. `out` is written only when the status is
 * `Ok`.
 */
export interface CameraTargetReader {
  read2D(index: number, generation: number, out: TransformSample2D): CameraTargetStatus;
  read3D(index: number, generation: number, out: TransformSample3D): CameraTargetStatus;
}

/** Update ticks without a read after which the ref of a target goes back. */
const GRACE_TICKS = 2;

/** No generation: entity generations start at 0 and are never negative. */
const NO_GENERATION = -1;

interface TargetSlot {
  generation: number;
  /** Packed once per generation: a frame must not allocate a bigint. */
  id: EntityId;
  ref2D: TransformRef2D | undefined;
  ref3D: TransformRef3D | undefined;
  /** Tick of the last read, for the sweep. */
  seen: number;
  /** A read of that kind found a create that waits: the next tick asks for its history. */
  waits2D: boolean;
  waits3D: boolean;
  /** `generation` is destroyed. Reset when the slot moves to another generation. */
  dead: boolean;
  /**
   * Another generation of this index, known to be destroyed, kept apart from `dead`: a stale and a
   * live follower of one index share the slot (packages/camera-core/tests/camera-system-query.test.ts:292-309),
   * and two stale followers must not evict each other.
   */
  deadGeneration: number;
}

/** The target poses of one engine. */
class TargetReader implements CameraTargetReader {
  private readonly slots = new Map<number, TargetSlot>();
  private readonly reader2D: TransformReader2D;
  private readonly reader3D: TransformReader3D;
  private readonly unhookTick: () => void;
  private tick = 0;

  constructor(private readonly engine: GwenPluginEngine) {
    this.reader2D = engine.inject("transform:2d");
    this.reader3D = engine.inject("transform:3d");
    this.unhookTick = asFullEngine(engine).hooks.hook("engine:before-update", this.onTick);
  }

  read2D(index: number, generation: number, out: TransformSample2D): CameraTargetStatus {
    const slot = this.slotOf(index, generation);
    if (slot === undefined || slot.dead) return CameraTargetStatus.Gone;
    if (isEntityDormant(asFullEngine(this.engine), slot.id)) return CameraTargetStatus.Dormant;
    const reader = this.reader2D;
    slot.ref2D ??= reader.has(slot.id) ? reader.track(slot.id) : undefined;
    if (slot.ref2D === undefined) return this.lost(slot, false);
    if (reader.read(slot.ref2D, out)) return CameraTargetStatus.Ok;
    return reader.has(slot.id) ? CameraTargetStatus.Pending : this.lost(slot, false);
  }

  read3D(index: number, generation: number, out: TransformSample3D): CameraTargetStatus {
    const slot = this.slotOf(index, generation);
    if (slot === undefined || slot.dead) return CameraTargetStatus.Gone;
    if (isEntityDormant(asFullEngine(this.engine), slot.id)) return CameraTargetStatus.Dormant;
    const reader = this.reader3D;
    slot.ref3D ??= reader.has(slot.id) ? reader.track(slot.id) : undefined;
    if (slot.ref3D === undefined) return this.lost(slot, true);
    if (reader.read(slot.ref3D, out)) return CameraTargetStatus.Ok;
    return reader.has(slot.id) ? CameraTargetStatus.Pending : this.lost(slot, true);
  }

  /** Gives back every ref and stops the clock. Called when the engine stops. */
  dispose(): void {
    this.unhookTick();
    this.slots.forEach(this.releaseSlot);
    this.slots.clear();
  }

  /** A target with no transform: `Gone` once it is destroyed, `Pending` while its create waits. */
  private lost(slot: TargetSlot, is3D: boolean): CameraTargetStatus {
    if (this.engine.isAlive(slot.id)) return CameraTargetStatus.NoTransform;
    if (this.waits(slot.id)) {
      if (is3D) slot.waits3D = true;
      else slot.waits2D = true;
      return CameraTargetStatus.Pending;
    }
    slot.dead = true;
    this.releaseRefs(slot);
    return CameraTargetStatus.Gone;
  }

  /**
   * Whether `id`, which is not alive, is made in an open chunk loop. Nothing is asked once the
   * engine disposes its resources: `isAliveAfterPendingOps` throws when the component registry is
   * gone, and that can be before this reader is disposed.
   */
  private waits(id: EntityId): boolean {
    const { disposables } = this.engine;
    if ("closed" in disposables && disposables.closed) return false;
    return isAliveAfterPendingOps(this.engine, id);
  }

  /** The slot of `index` for `generation`, marked as read. `undefined` for a recycled target. */
  private slotOf(index: number, generation: number): TargetSlot | undefined {
    let slot = this.slots.get(index);
    if (slot === undefined) {
      slot = {
        generation,
        id: createEntityId(index, generation),
        ref2D: undefined,
        ref3D: undefined,
        seen: this.tick,
        waits2D: false,
        waits3D: false,
        dead: false,
        deadGeneration: NO_GENERATION,
      };
      this.slots.set(index, slot);
    } else if (slot.generation !== generation) {
      if (slot.deadGeneration === generation) return undefined;
      const id = createEntityId(index, generation);
      if (!this.engine.isAlive(id) && !this.waits(id)) {
        slot.deadGeneration = generation;
        return undefined;
      }
      this.releaseRefs(slot);
      slot.generation = generation;
      slot.id = id;
      slot.dead = false;
    }
    slot.seen = this.tick;
    return slot;
  }

  private releaseRefs(slot: TargetSlot): void {
    if (slot.ref2D !== undefined) this.reader2D.release(slot.ref2D);
    if (slot.ref3D !== undefined) this.reader3D.release(slot.ref3D);
    slot.ref2D = undefined;
    slot.ref3D = undefined;
  }

  private readonly releaseSlot = (slot: TargetSlot): void => {
    this.releaseRefs(slot);
  };

  /** One tick per update. Gives back the refs that no consumer read for `GRACE_TICKS` ticks. */
  private readonly onTick = (): void => {
    this.tick += 1;
    if (this.slots.size > 0) this.slots.forEach(this.sweepSlot);
  };

  /** Tracks what was asked while the create waited, so the first pass after it reads `Ok`. */
  private trackMade(slot: TargetSlot): void {
    const { reader2D, reader3D } = this;
    if (slot.waits2D && reader2D.has(slot.id)) slot.ref2D ??= reader2D.track(slot.id);
    if (slot.waits3D && reader3D.has(slot.id)) slot.ref3D ??= reader3D.track(slot.id);
    slot.waits2D = false;
    slot.waits3D = false;
  }

  private readonly sweepSlot = (slot: TargetSlot, index: number): void => {
    if (this.tick - slot.seen < GRACE_TICKS) {
      if (slot.waits2D || slot.waits3D) this.trackMade(slot);
      return;
    }
    this.releaseRefs(slot);
    this.slots.delete(index);
  };
}

const readers = createEngineLocal<TargetReader>(
  (engine) => new TargetReader(engine),
  (reader) => reader.dispose(),
);

/**
 * The target reader of `engine`, shared by every consumer. Created on first access. It keeps one
 * tracked ref per target and gives it back after two update ticks without a read: read it every
 * frame, from any phase.
 *
 * @example
 * ```ts
 * const reader = getCameraTargetReader(engine)
 * const pose = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }
 * const { index, generation } = unpackEntityId(targetId)
 * if (reader.read2D(index, generation, pose) === CameraTargetStatus.Ok) {
 *   // pose.x and pose.y are where the target is drawn
 * }
 * ```
 */
export function getCameraTargetReader(engine: GwenPluginEngine): CameraTargetReader {
  return readers.get(engine);
}
