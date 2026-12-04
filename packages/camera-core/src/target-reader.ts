// packages/camera-core/src/target-reader.ts
/**
 * @file The pose of a follow target, read through the engine transform readers.
 *
 * Internal. One tracked ref per target, shared by every camera of an engine; a target that no
 * camera read during a frame gives its ref back at the end of that frame. A pose is one step behind
 * the target (docs/essentials/engine.md:304); `read` is false until the history is committed and
 * `has` ignores dormancy (docs/essentials/engine.md:294, :298).
 */

import { createEngineLocal } from "@gwenjs/core";
import type { GwenEngine } from "@gwenjs/core";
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

/** What a read found. `Pending`: the target has a transform but its history is not committed yet. */
export const TargetStatus = { Ok: 0, Pending: 1, Absent: 2 } as const;
export type TargetStatus = (typeof TargetStatus)[keyof typeof TargetStatus];

interface TargetSlot {
  generation: number;
  /** Packed once per generation: a frame must not allocate a bigint. */
  id: EntityId;
  ref2D: TransformRef2D | undefined;
  ref3D: TransformRef3D | undefined;
  seen: number; // frame of the last read, for the sweep
}

/** The target poses of one engine. */
export class TargetReader {
  /** Written by a `read2D` that returned `Ok`. Hoisted: a read allocates nothing. */
  readonly pose2D: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  readonly pose3D: TransformSample3D = {
    x: 0,
    y: 0,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };

  private readonly slots = new Map<number, TargetSlot>();
  private readonly reader2D: TransformReader2D;
  private readonly reader3D: TransformReader3D;
  private frame = 0;

  constructor(private readonly engine: GwenEngine) {
    this.reader2D = engine.inject("transform:2d");
    this.reader3D = engine.inject("transform:3d");
  }

  /** Call before the first read of a frame. */
  beginFrame(): void {
    this.frame += 1;
  }

  /** Releases the refs of every slot that no read reached during this frame. */
  endFrame(): void {
    this.slots.forEach(this.sweepSlot);
  }

  /** Reads the 2D pose of the target at `index` and `generation` into `pose2D`. */
  read2D(index: number, generation: number): TargetStatus {
    const slot = this.slotOf(index, generation);
    if (slot === undefined) return TargetStatus.Absent;
    const reader = this.reader2D;
    slot.ref2D ??= reader.has(slot.id) ? reader.track(slot.id) : undefined;
    if (slot.ref2D === undefined) return TargetStatus.Absent;
    if (reader.read(slot.ref2D, this.pose2D)) return TargetStatus.Ok;
    return reader.has(slot.id) ? TargetStatus.Pending : TargetStatus.Absent;
  }

  /** Reads the 3D pose of the target at `index` and `generation` into `pose3D`. */
  read3D(index: number, generation: number): TargetStatus {
    const slot = this.slotOf(index, generation);
    if (slot === undefined) return TargetStatus.Absent;
    const reader = this.reader3D;
    slot.ref3D ??= reader.has(slot.id) ? reader.track(slot.id) : undefined;
    if (slot.ref3D === undefined) return TargetStatus.Absent;
    if (reader.read(slot.ref3D, this.pose3D)) return TargetStatus.Ok;
    return reader.has(slot.id) ? TargetStatus.Pending : TargetStatus.Absent;
  }

  /** The slot of `index` for `generation`, marked as read. `undefined` for a dead or recycled target. */
  private slotOf(index: number, generation: number): TargetSlot | undefined {
    let slot = this.slots.get(index);
    if (slot === undefined) {
      slot = {
        generation,
        id: createEntityId(index, generation),
        ref2D: undefined,
        ref3D: undefined,
        seen: this.frame,
      };
      this.slots.set(index, slot);
    } else if (slot.generation !== generation) {
      const id = createEntityId(index, generation);
      if (!this.engine.isAlive(id)) return undefined;
      this.releaseRefs(slot);
      slot.generation = generation;
      slot.id = id;
    }
    slot.seen = this.frame;
    return slot;
  }

  private releaseRefs(slot: TargetSlot): void {
    if (slot.ref2D !== undefined) this.reader2D.release(slot.ref2D);
    if (slot.ref3D !== undefined) this.reader3D.release(slot.ref3D);
    slot.ref2D = undefined;
    slot.ref3D = undefined;
  }

  private readonly sweepSlot = (slot: TargetSlot, index: number): void => {
    if (slot.seen === this.frame) return;
    this.releaseRefs(slot);
    this.slots.delete(index);
  };
}

const readers = createEngineLocal<TargetReader>((engine) => new TargetReader(engine));

/** The target reader owned by `engine`. Created on first access. */
export function getTargetReader(engine: GwenEngine): TargetReader {
  return readers.get(engine);
}
