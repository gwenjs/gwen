/** @file A `screenToRay` once the cameras are known, and a frame that nobody reads. */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";
import { Camera, CameraSystem, setCameraViewport } from "@gwenjs/camera-core";
import {
  RenderHostPlugin,
  ScreenPlugin,
  screenToRay,
  StaticSizeProvider,
} from "@gwenjs/renderer-core";

const READS = 4000;
const REPEATS = 15;
const WARMUP = 5;
/** Over the ray of a store that no system fills: asking the system costs nothing more. */
const MAX_BYTES_OF_ASKING = 16;

async function open(withSystem: boolean): Promise<RealEngineHandle> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  const { engine } = handle;
  await engine.use(RenderHostPlugin({ viewports: { main: { x: 0, y: 0, width: 1, height: 1 } } }));
  await engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 800, height: 600 }) }));
  if (withSystem) await engine.use(CameraSystem());
  await engine.startExternal();
  if (withSystem) {
    // The one that is hidden counts in the ask too, and so does an inactive one.
    for (const [priority, active] of [
      [0, 1],
      [5, 1],
      [9, 0],
    ] as const) {
      const id = engine.createEntity();
      const fields = { active, priority, projectionType: 0, zoom: 1, near: 0.1, far: 1000 };
      const at = { x: 100, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, fov: 0, noPlace: 0 };
      engine.addComponent(id, Camera, { ...fields, ...at });
      setCameraViewport(engine, id, "main");
    }
    await engine.advance(1 / 60);
  } else {
    engine.inject("cameraManager").set("main", {
      worldTransform: { position: { x: 100, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
      projection: { type: "orthographic", zoom: 1, near: 0.1, far: 1000 },
      viewportId: "main",
      active: true,
      priority: 5,
    });
  }
  return handle;
}

async function median(ops: number, run: () => Promise<void> | void): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(run, { warmup: WARMUP, ops });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

const perRead = ({ engine }: RealEngineHandle): Promise<number> =>
  median(READS, () => {
    engine.run(() => {
      for (let i = 0; i < READS; i += 1) screenToRay(400, 300);
    });
  });

test("a read of known cameras costs its ray", async () => {
  const bare = await open(false);
  const cameras = await open(true);
  try {
    expect(cameras.engine.run(() => screenToRay(400, 300)).origin.x).toBe(100);
    const without = await perRead(bare);
    const asked = await perRead(cameras);
    // Printed for the comparison with the base: a frame that nobody reads.
    const frame = await median(READS, async () => {
      for (let i = 0; i < READS; i += 1) await cameras.engine.advance(1 / 60);
    });
    process.stdout.write(
      `bytes per read: ${String([without, asked])} (store, system), per frame: ${String(frame)}\n`,
    );
    expect(asked - without).toBeLessThan(MAX_BYTES_OF_ASKING);
  } finally {
    await cameras.dispose();
    await bare.dispose();
  }
}, 300_000);
