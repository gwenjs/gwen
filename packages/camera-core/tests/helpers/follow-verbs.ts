// packages/camera-core/tests/helpers/follow-verbs.ts
/**
 * @file What the follow verb tests share. The three verbs are reached by name through
 * `Reflect.get`, so an absent export fails an assertion and never a TypeError. The error classes
 * are never imported: a test reads `code` and `message`. `addCamera` makes a camera as a plugin
 * does, with no `FollowTarget` (`addFollower` in `follow-target.ts` always adds one).
 */
import { expect } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Camera } from "../../src/components.js";
import { setCameraViewport } from "../../src/engine-verbs.js";
import * as root from "../../src/index.js";

export const SEE_URL = "See https://gwenjs.github.io/gwen/api/errors";

/** What `getCameraFollow` returns, as the tests read it. */
export interface FollowView {
  targetId: bigint;
  lerp: number;
  offset: { x: number; y: number; z: number };
  source: string;
  /** `undefined` while `getCameraFollow` does not report it. */
  offsetSpace: string | undefined;
}

/** A verb of the package root. The guard fails an assertion while the export is absent. */
export function verb(name: string): (...args: unknown[]) => unknown {
  const fn: unknown = Reflect.get(root, name);
  expect(typeof fn, `${name} is exported as a function`).toBe("function");
  if (typeof fn !== "function") throw new Error(`${name} is not a function`);
  return (...args) => Reflect.apply(fn, undefined, args);
}

export function setFollow(
  engine: GwenEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts?: unknown,
): void {
  verb("setCameraFollow")(engine, cameraId, targetId, opts);
}

export function clearFollow(engine: GwenEngine, cameraId: EntityId): void {
  verb("clearCameraFollow")(engine, cameraId);
}

/** What `setCameraFollow` throws, or `undefined`. The export is checked outside the `try`. */
export function setFollowError(
  engine: GwenEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts?: unknown,
): unknown {
  const set = verb("setCameraFollow");
  return thrownBy(() => set(engine, cameraId, targetId, opts));
}

/** What `clearCameraFollow` throws, or `undefined`. */
export function clearFollowError(engine: GwenEngine, cameraId: EntityId): unknown {
  const clear = verb("clearCameraFollow");
  return thrownBy(() => clear(engine, cameraId));
}

/** `getCameraFollow(engine, cameraId)`: the follow the camera reads, or `undefined`. */
export function followOf(engine: GwenEngine, cameraId: EntityId): FollowView | undefined {
  const info: unknown = verb("getCameraFollow")(engine, cameraId);
  if (info === undefined) return undefined;
  if (typeof info !== "object" || info === null) throw new Error("getCameraFollow: not an object");
  const targetId: unknown = Reflect.get(info, "targetId");
  const lerp: unknown = Reflect.get(info, "lerp");
  const offset: unknown = Reflect.get(info, "offset");
  const source: unknown = Reflect.get(info, "source");
  const offsetSpace: unknown = Reflect.get(info, "offsetSpace");
  if (typeof targetId !== "bigint") throw new Error("getCameraFollow: targetId is not an id");
  if (typeof lerp !== "number") throw new Error("getCameraFollow: lerp is not a number");
  if (typeof source !== "string") throw new Error("getCameraFollow: source is not a string");
  if (typeof offset !== "object" || offset === null) throw new Error("getCameraFollow: no offset");
  const axis = (name: string): number => {
    const value: unknown = Reflect.get(offset, name);
    if (typeof value !== "number") throw new Error(`getCameraFollow: offset.${name} is missing`);
    return value;
  };
  return {
    targetId,
    lerp,
    offset: { x: axis("x"), y: axis("y"), z: axis("z") },
    source,
    offsetSpace: typeof offsetSpace === "string" ? offsetSpace : undefined,
  };
}

export function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

export function codeOf(thrown: unknown): string {
  expect(thrown).toBeInstanceOf(GwenError);
  if (!(thrown instanceof GwenError)) throw new Error("expected a GwenError");
  return thrown.code;
}

export function messageOf(thrown: unknown): string {
  expect(thrown).toBeInstanceOf(GwenError);
  if (!(thrown instanceof GwenError)) throw new Error("expected a GwenError");
  return thrown.message;
}

export interface CameraSpec {
  projectionType?: 0 | 1 | 2;
  x?: number;
  y?: number;
  z?: number;
  viewport?: string;
}

/** A live camera bound to a viewport, with no `FollowTarget`. */
export function addCamera(engine: GwenEngine, spec: CameraSpec = {}): EntityId {
  const { projectionType = 0, x = 0, y = 0, z = 0, viewport = "main" } = spec;
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { active: 1, projectionType, x, y, z, zoom: 1 });
  setCameraViewport(engine, id, viewport);
  return id;
}

/** Where the camera pushed for `viewport` sits after the last frame. */
export function pushed(engine: GwenEngine, viewport = "main") {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position;
}
