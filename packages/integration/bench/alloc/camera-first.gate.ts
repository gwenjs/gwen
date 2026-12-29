/**
 * @file A picture with no fixed step draws a camera that no step has pushed. With none left to
 * push, a picture costs what one empty `engine:render` handler costs: camera-core adds nothing.
 *
 * Real engine, real `RenderHostPlugin`. The engine measured against has no `CameraSystem` and one
 * empty handler (the dispatch of the engine allocates per handler). The cameras of the other one
 * hold two component sets: one the first picture pushed, an inactive one, and one with no place
 * whose target has no transform, so it is never pushed.
 */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import { Camera, CameraSystem, FollowTarget, setCameraViewport } from "@gwenjs/camera-core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { unpackEntityId } from "#gwen/core";

/** Pictures per sample. The fixed bytes of the measure are shared by them. */
const PICTURES = 4000;
const REPEATS = 15;
const WARMUP = 5;
/** One object per picture is 16 B or more. */
const MAX_BYTES_PER_PICTURE = 16;
/** A display of 1e-9 s runs no step. */
const NO_STEP = 1e-9;

async function open(withCameras: boolean): Promise<RealEngineHandle> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  await handle.engine.use(RenderHostPlugin());
  if (withCameras) await handle.engine.use(CameraSystem());
  else handle.engine.hooks.hook("engine:render", () => {});
  await handle.engine.startExternal();
  return handle;
}

/** A camera with no place on `viewport`. */
function camera(handle: RealEngineHandle, viewport: string, x: number, active = 1) {
  const { engine } = handle;
  const id = engine.createEntity();
  const fields = { active, priority: 0, projectionType: 0, zoom: 1, near: 0.1, far: 1000 };
  const at = { x, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, fov: 0, noPlace: 1 };
  engine.addComponent(id, Camera, { ...fields, ...at });
  setCameraViewport(engine, id, viewport);
  return id;
}

/** The median bytes of one picture with no step. */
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
