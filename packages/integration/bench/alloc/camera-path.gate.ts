/** @file A camera on a path with every field allocates nothing more, in steps and in pictures. */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  Camera,
  CameraPath,
  CameraSystem,
  clearCameraPath,
  setCameraPath,
  setCameraViewport,
  type EasingName,
} from "@gwenjs/camera-core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import type { EntityId } from "@gwenjs/schema";

const CAMERAS = 8;
const FRAMES = 4000;
const REPEATS = 15;
const WARMUP = 5;
/** Under the size of one boxed number for each camera: 16 bytes. */
const MAX_BYTES_PER_CAMERA = 4;
const STEP = 1 / 60;
const NO_STEP = 1e-9;
/** No segment ends while the gate runs. */
const LONG = 1e6;
const CURVES: readonly EasingName[] = ["linear", "easeIn", "easeOutCubic", "easeInOutCubic"];

interface Game {
  handle: RealEngineHandle;
  cameras: EntityId[];
}

/** Half the cameras are orthographic, half perspective. */
async function open(): Promise<Game> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  await handle.engine.use(RenderHostPlugin());
  await handle.engine.use(CameraSystem());
  await handle.engine.startExternal();
  const { engine } = handle;
  const cameras: EntityId[] = [];
  for (let index = 0; index < CAMERAS; index += 1) {
    const id = engine.createEntity();
    const fields = { active: 1, priority: 0, projectionType: index % 2, near: 0.1, far: 1000 };
    // No whole number: a camera state boxes the same numbers with and without a path.
    const at = { x: 100.25, y: 0.5, z: 0.5, rotX: 0.25, rotY: 0.25, rotZ: 0.5, noPlace: 0 };
    engine.addComponent(id, Camera, { ...fields, ...at, zoom: 1.5, fov: 1.25 });
    setCameraViewport(engine, id, `view${index}`);
    cameras.push(id);
  }
  await engine.advance(STEP);
  return { handle, cameras };
}

function addPaths({ handle, cameras }: Game): void {
  const { engine } = handle;
  cameras.forEach((id, index) => {
    const easing = CURVES[index % CURVES.length] ?? "linear";
    const waypoint = {
      position: { x: 900.5, y: 700.5, z: 300.5 },
      rotation: { x: -3.1, y: 3.1, z: -3.1 },
      zoom: 2.5,
      fov: 0.75,
      duration: LONG,
      easing,
    };
    setCameraPath(engine, id, { waypoints: [waypoint], opts: {}, elapsed: LONG / 3 });
    engine.addComponent(id, CameraPath, { index: 0, progress: 0 });
  });
}

function removePaths({ handle, cameras }: Game): void {
  for (const id of cameras) {
    clearCameraPath(handle.engine, id);
    handle.engine.removeComponent(id, CameraPath);
  }
}

async function perFrame({ handle }: Game, dt: number): Promise<number> {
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

/** One engine measured, then the same one with a path on each camera: no more bytes. */
async function expectFreePath(label: string): Promise<void> {
  const game = await open();
  try {
    const both = async () => [await perFrame(game, STEP), await perFrame(game, NO_STEP)];
    // The first rounds read lower than all the later ones. With paths once: the baseline is read
    // by code that has already seen a path.
    addPaths(game);
    await both();
    removePaths(game);
    await both();
    const without = await both();
    addPaths(game);
    const withOne = await both();
    process.stdout.write(
      `${label}, bytes per step and per picture: ${String(without)} without, ${String(withOne)} with\n`,
    );

    // The paths played: a third of the way at the start, still on their first waypoint.
    for (const id of game.cameras) {
      expect(game.handle.engine.getComponent(id, CameraPath)?.progress).toBeGreaterThan(0.3);
      expect(game.handle.engine.getComponent(id, Camera)?.x).toBeGreaterThan(100.25);
    }
    for (const [at, bytes] of withOne.entries()) {
      expect(bytes - (without[at] ?? Number.NaN)).toBeLessThan(CAMERAS * MAX_BYTES_PER_CAMERA);
    }
  } finally {
    await game.handle.dispose();
  }
}

// One engine, as a game has.
test("a path costs nothing for each camera", async () => {
  await expectFreePath("first engine");
}, 300_000);

// A second engine of the process (a game started again, a test) runs the same code twice over.
test("a path costs nothing in a second engine", async () => {
  const first = await open();
  try {
    addPaths(first);
    for (let i = 0; i < FRAMES * WARMUP; i += 1) await first.handle.engine.advance(STEP);
  } finally {
    await first.handle.dispose();
  }
  await expectFreePath("second engine");
}, 300_000);
