// packages/camera-core/tests/helpers/follow-verbs.ts
/**
 * @file What the follow verb tests share. The three verbs come from the package. The error classes
 * are never imported: a test reads `code` and `message`. `addCamera` makes a camera as a plugin
 * does, with no `FollowTarget` (`addFollower` in `follow-target.ts` always adds one).
 */
import type { GwenEngine } from "#gwen/core";
import { expect } from "vitest";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Camera } from "../../src/components.js";
import { setCameraViewport } from "../../src/engine-verbs.js";
import { clearCameraFollow, getCameraFollow, setCameraFollow } from "../../src/index.js";
import type { CameraFollowInfo, FollowOpts } from "../../src/types.js";
import { setCameraFollowUnchecked } from "./unchecked-follow.js";

export const SEE_URL = "See https://gwenjs.github.io/gwen/api/errors";

export function setFollow(
  engine: GwenEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts?: FollowOpts,
): void {
  setCameraFollow(engine, cameraId, targetId, opts);
}

export function clearFollow(engine: GwenEngine, cameraId: EntityId): void {
  clearCameraFollow(engine, cameraId);
}

/** What `setCameraFollow` throws, or `undefined`. */
export function setFollowError(
  engine: GwenEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts?: FollowOpts,
): unknown {
  return thrownBy(() => setCameraFollow(engine, cameraId, targetId, opts));
}

/** What `setCameraFollow` throws for options its type refuses, as a JS caller could pass them. */
export function setFollowUncheckedError(
  engine: GwenEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts: unknown,
): unknown {
  return thrownBy(() => setCameraFollowUnchecked(engine, cameraId, targetId, opts));
}

/** What `clearCameraFollow` throws, or `undefined`. */
export function clearFollowError(engine: GwenEngine, cameraId: EntityId): unknown {
  return thrownBy(() => clearCameraFollow(engine, cameraId));
}

/** `getCameraFollow(engine, cameraId)`: the follow the camera reads, or `undefined`. */
export function followOf(engine: GwenEngine, cameraId: EntityId): CameraFollowInfo | undefined {
  return getCameraFollow(engine, cameraId);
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
