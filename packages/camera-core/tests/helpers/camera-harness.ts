// packages/camera-core/tests/helpers/camera-harness.ts
/**
 * @file Real engine, real `CameraSystem`, real `advance`, shared by the clock, path and destroy
 * tests. Every engine made here is stopped by `closeEngines`, called from the test's `afterEach`.
 */

import { expect } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import type { EntityId } from "@gwenjs/schema";
import { RenderHostPlugin, ScreenPlugin } from "@gwenjs/renderer-core";
import { Camera, CameraPath, CameraShake } from "../../src/components.js";
import { CameraSystem } from "../../src/camera-system.js";
import { setCameraViewport } from "../../src/engine-verbs.js";

export const DT = 1 / 60;

const openEngines: GwenEngine[] = [];

/** Stop every engine opened by `makeEngine`. */
export async function closeEngines(): Promise<void> {
  while (openEngines.length > 0) await openEngines.pop()?.stop();
}

/** An engine with the render host, one `main` viewport and `CameraSystem`. `options` adds to the defaults. */
export async function makeEngine(
  options: Partial<NonNullable<Parameters<typeof createEngine>[0]>> = {},
): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100, ...options });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.use(ScreenPlugin());
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(CameraSystem());
  return engine;
}

/** An orthographic camera at the origin, bound to `main`. Optional shake and path components. */
export function addCamera(
  engine: GwenEngine,
  opts: { shake?: { trauma: number; decay: number }; path?: boolean } = {},
): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Camera, {
    active: 1,
    priority: 0,
    projectionType: 0,
    zoom: 1,
    fov: 0,
    near: 0.1,
    far: 1000,
    x: 0,
    y: 0,
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
  });
  setCameraViewport(engine, id, "main");
  if (opts.shake !== undefined) {
    engine.addComponent(id, CameraShake, { ...opts.shake, maxX: 10, maxY: 10 });
  }
  if (opts.path === true) engine.addComponent(id, CameraPath, { index: 0, progress: 0 });
  return id;
}

/** What the renderer reads for `main`, after the last `advance`. */
export function positionOf(engine: GwenEngine): { x: number; y: number; z: number } {
  const state = engine.inject("cameraManager").get("main");
  expect(state, "a camera is pushed for main").toBeDefined();
  if (state === undefined) throw new Error("no camera for main");
  const { x, y, z } = state.worldTransform.position;
  return { x, y, z };
}

/** Advance `count` frames of `DT` and return the x offset pushed after each one. */
export async function xAfterEachFrame(engine: GwenEngine, count: number): Promise<number[]> {
  const xs: number[] = [];
  for (let i = 0; i < count; i += 1) {
    await engine.advance(DT);
    xs.push(positionOf(engine).x);
  }
  return xs;
}
