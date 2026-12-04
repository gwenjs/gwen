// packages/camera-core/tests/helpers/follow-lost.ts
/**
 * @file What the target reader and `camera:follow-lost` tests share. The new exports are reached
 * by name through `Reflect.get`, so an absent export fails an assertion and never a TypeError.
 */
import { expect } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import type { EntityId, TransformSample2D, TransformSample3D } from "@gwenjs/schema";
import * as root from "../../src/index.js";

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

function exportedObject(name: string): object {
  const value: unknown = Reflect.get(root, name);
  expect(typeof value, `${name} is exported as an object`).toBe("object");
  if (typeof value !== "object" || value === null) throw new Error(`${name} is not exported`);
  return value;
}

function exportedFunction(name: string): (...args: unknown[]) => unknown {
  const value: unknown = Reflect.get(root, name);
  expect(typeof value, `${name} is exported as a function`).toBe("function");
  if (typeof value !== "function") throw new Error(`${name} is not exported`);
  return (...args) => Reflect.apply(value, undefined, args);
}

/** `CameraTargetStatus`, read from the package root. */
export function statuses(): TargetStatuses {
  const table = exportedObject("CameraTargetStatus");
  const read = (key: string): number => {
    const value: unknown = Reflect.get(table, key);
    if (typeof value !== "number") throw new Error(`CameraTargetStatus.${key} is not a number`);
    return value;
  };
  return {
    Ok: read("Ok"),
    Pending: read("Pending"),
    NoTransform: read("NoTransform"),
    Gone: read("Gone"),
  };
}

/** `getCameraTargetReader(engine)`, read from the package root. */
export function readerOf(engine: GwenEngine): TargetReaderView {
  const reader: unknown = exportedFunction("getCameraTargetReader")(engine);
  if (typeof reader !== "object" || reader === null) throw new Error("no reader came back");
  const call = (name: string, args: unknown[]): number => {
    const status: unknown = Reflect.apply(Reflect.get(reader, name), reader, args);
    if (typeof status !== "number") throw new Error(`${name} did not return a status`);
    return status;
  };
  return {
    read2D: (index, generation, out) => call("read2D", [index, generation, out]),
    read3D: (index, generation, out) => call("read3D", [index, generation, out]),
  };
}

/** The reader object itself, for the tests that compare two engines. */
export function readerObject(engine: GwenEngine): object {
  const reader: unknown = exportedFunction("getCameraTargetReader")(engine);
  if (typeof reader !== "object" || reader === null) throw new Error("no reader came back");
  return reader;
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
