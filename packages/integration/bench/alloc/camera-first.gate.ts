/**
 * @file A picture with no fixed step and nothing left to push costs what it costs with no
 * `CameraSystem`: a pushed camera, an inactive one and one that lost its target, two sets.
 */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import { Camera, CameraSystem, FollowTarget, setCameraViewport } from "@gwenjs/camera-core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { unpackEntityId } from "@gwenjs/schema";

const PICTURES = 4000;
const REPEATS = 15;
const WARMUP = 5;
const MAX_BYTES_PER_PICTURE = 16;
/** A display of 1e-9 s runs no step. */
const NO_STEP = 1e-9;

async function open(withCameras: boolean): Promise<RealEngineHandle> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  await handle.engine.use(RenderHostPlugin());
  if (withCameras) await handle.engine.use(CameraSystem());
  await handle.engine.startExternal();
  return handle;
}

function camera(handle: RealEngineHandle, viewport: string, x: number, active = 1) {
  const { engine } = handle;
  const id = engine.createEntity();
  const fields = { active, priority: 0, projectionType: 0, zoom: 1, near: 0.1, far: 1000 };
  const at = { x, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, fov: 0, noPlace: 1 };
  engine.addComponent(id, Camera, { ...fields, ...at });
  setCameraViewport(engine, id, viewport);
  return id;
}

async function perPicture(handle: RealEngineHandle): Promise<number> {
  const { engine } = handle;
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      async () => {
        for (let i = 0; i < PICTURES; i += 1) await engine.advance(NO_STEP);
      },
      { warmup: WARMUP, ops: PICTURES },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

test("no step costs nothing", async () => {
  const bare = await open(false);
  const cameras = await open(true);
  try {
    const { engine } = cameras;
    camera(cameras, "main", 100);
    camera(cameras, "hud", 5, 0);
    // A follow of an entity with no transform: the camera never gets a place.
    const lost = camera(cameras, "minimap", 0);
    engine.addComponent(lost, FollowTarget, {
      entityId: unpackEntityId(engine.createEntity()),
      lerp: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
    });

    await engine.advance(NO_STEP);
    expect(engine.frame.steps).toBe(0);
    const state = engine.inject("cameraManager").get("main");
    expect(state?.worldTransform.position.x).toBe(100);
    expect(engine.inject("cameraManager").get("minimap")).toBeUndefined();

    const without = await perPicture(bare);
    const withCameras = await perPicture(cameras);
    process.stdout.write(`bytes per picture without CameraSystem: ${String(without)}\n`);
    process.stdout.write(`bytes per picture with CameraSystem: ${String(withCameras)}\n`);

    expect(engine.frame.steps).toBe(0);
    expect(withCameras - without).toBeLessThan(MAX_BYTES_PER_PICTURE);
  } finally {
    await cameras.dispose();
    await bare.dispose();
  }
}, 300_000);

const ROUNDS = 5000;

test("a destroyed camera leaves nothing", async () => {
  const handle = await open(true);
  try {
    const { engine } = handle;
    let shown = camera(handle, "main", 1);
    const levels = async () => {
      for (let i = 0; i < ROUNDS; i += 1) {
        await engine.advance(1 / 60);
        engine.destroyEntity(shown);
        shown = camera(handle, "main", 1);
        await engine.advance(NO_STEP);
      }
    };
    const report = await measureAllocations(levels, { warmup: 1, ops: ROUNDS });
    process.stdout.write(`bytes kept per camera: ${String(report.retainedBytes / ROUNDS)}\n`);
    expect(report.retainedBytes / ROUNDS).toBeLessThan(32);
  } finally {
    await handle.dispose();
  }
}, 300_000);
