/** @file A camera adjuster allocates nothing for each camera, in steps and in pictures. */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import { addCameraAdjuster, Camera, CameraSystem, setCameraViewport } from "@gwenjs/camera-core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";

const CAMERAS = 8;
const FRAMES = 4000;
const REPEATS = 15;
const WARMUP = 5;
/** Under the size of one boxed number for each camera: 16 bytes. */
const MAX_BYTES_PER_CAMERA = 4;
const STEP = 1 / 60;
const NO_STEP = 1e-9;

async function open(): Promise<RealEngineHandle> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  await handle.engine.use(RenderHostPlugin());
  await handle.engine.use(CameraSystem());
  await handle.engine.startExternal();
  const { engine } = handle;
  for (let index = 0; index < CAMERAS; index += 1) {
    const id = engine.createEntity();
    const fields = { active: 1, priority: 0, projectionType: 0, zoom: 1, near: 0.1, far: 1000 };
    // No whole number: a camera state boxes the same numbers with and without an adjuster.
    const at = { x: 100.25, y: 0.5, z: 0.5, rotX: 0.25, rotY: 0.25, rotZ: 0.5, fov: 0, noPlace: 0 };
    engine.addComponent(id, Camera, { ...fields, ...at });
    setCameraViewport(engine, id, `view${index}`);
  }
  await engine.advance(STEP);
  return handle;
}

async function perFrame(handle: RealEngineHandle, dt: number): Promise<number> {
  const { engine } = handle;
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      async () => {
        for (let i = 0; i < FRAMES; i += 1) await engine.advance(dt);
      },
      { warmup: WARMUP, ops: FRAMES },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

let calls = 0;

/** Writes the six numbers, none of them whole. */
function addWriter(handle: RealEngineHandle): void {
  addCameraAdjuster(handle.engine, "gate", (camera) => {
    calls += 1;
    camera.x += 0.5;
    camera.y = camera.x * 0.25;
    camera.z = camera.y + 0.125;
    camera.rotX = camera.z * 0.001;
    camera.rotY = camera.x * 0.001;
    camera.rotZ = 0.5;
  });
}

/** One engine measured, then the same one with an adjuster: no more bytes for each camera. */
async function expectFreeAdjuster(label: string): Promise<void> {
  const handle = await open();
  try {
    const both = async () => [await perFrame(handle, STEP), await perFrame(handle, NO_STEP)];
    await both(); // the first rounds read lower than all the later ones
    const without = await both();
    calls = 0;
    addWriter(handle);
    const withOne = await both();
    process.stdout.write(
      `${label}, bytes per step and per picture: ${String(without)} without, ${String(withOne)} with\n`,
    );

    expect(calls).toBeGreaterThan(FRAMES * CAMERAS);
    for (const [at, bytes] of withOne.entries()) {
      expect(bytes - (without[at] ?? Number.NaN)).toBeLessThan(CAMERAS * MAX_BYTES_PER_CAMERA);
    }
  } finally {
    await handle.dispose();
  }
}

// One engine, as a game has.
test("an adjuster costs nothing for each camera", async () => {
  await expectFreeAdjuster("first engine");
}, 300_000);

// A second engine of the process (a game started again, a test) runs the same code twice over.
test("an adjuster costs nothing in a second engine", async () => {
  const first = await open();
  try {
    addWriter(first);
    for (let i = 0; i < FRAMES * WARMUP; i += 1) await first.engine.advance(STEP);
  } finally {
    await first.dispose();
  }
  await expectFreeAdjuster("second engine");
}, 300_000);
