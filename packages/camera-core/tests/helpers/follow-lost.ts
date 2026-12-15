// packages/camera-core/tests/helpers/follow-lost.ts
/**
 * @file What the target reader and `camera:follow-lost` tests share. The reader and its statuses
 * come from the package root.
 */
import type { GwenEngine } from "#gwen/core";
import type { EntityId, TransformSample2D, TransformSample3D } from "@gwenjs/schema";
import { CameraTargetStatus, getCameraTargetReader } from "../../src/index.js";

export interface TargetStatuses {
  Ok: number;
  Pending: number;
  NoTransform: number;
  Gone: number;
}

/** The reader as the tests use it: the status comes back, the pose lands in `out`. */
export interface TargetReaderView {
  read2D(index: number, generation: number, out: TransformSample2D): number;
  read3D(index: number, generation: number, out: TransformSample3D): number;
}

export interface FollowLostEvent {
  cameraId: EntityId;
  targetId: EntityId;
  reason: string;
}

/** `CameraTargetStatus`, read from the package root. */
export function statuses(): TargetStatuses {
  return {
    Ok: CameraTargetStatus.Ok,
    Pending: CameraTargetStatus.Pending,
    NoTransform: CameraTargetStatus.NoTransform,
    Gone: CameraTargetStatus.Gone,
  };
}

/** `getCameraTargetReader(engine)`, read from the package root. */
export function readerOf(engine: GwenEngine): TargetReaderView {
  const reader = getCameraTargetReader(engine);
  return {
    read2D: (index, generation, out) => reader.read2D(index, generation, out),
    read3D: (index, generation, out) => reader.read3D(index, generation, out),
  };
}

/** The reader object itself, for the tests that compare two engines. */
export function readerObject(engine: GwenEngine): object {
  return getCameraTargetReader(engine);
}

export function sample2D(): TransformSample2D {
  return { x: -1, y: -1, rotation: -1, scaleX: -1, scaleY: -1 };
}

export function sample3D(): TransformSample3D {
  return {
    x: -1,
    y: -1,
    z: -1,
    qx: -1,
    qy: -1,
    qz: -1,
    qw: -1,
    scaleX: -1,
    scaleY: -1,
    scaleZ: -1,
  };
}

/** Records every `camera:follow-lost` of `engine`, payload copied. */
export function recordFollowLost(engine: GwenEngine): FollowLostEvent[] {
  const events: FollowLostEvent[] = [];
  engine.hooks.hook("camera:follow-lost", (payload) => {
    events.push({ cameraId: payload.cameraId, targetId: payload.targetId, reason: payload.reason });
  });
  return events;
}
