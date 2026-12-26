/**
 * @file A frame whose zoom blends allocates nothing more to read the pose of a camera.
 *
 * Real engine, real `RenderHostPlugin` and `ScreenPlugin`. The loops run inside `engine:render`,
 * between two steps that differ in zoom, x and y: outside a render the pose is the state itself.
 */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations } from "@gwenjs/core/testing";
import { definePlugin } from "@gwenjs/kit/plugin";
import {
  readCameraPose,
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
  writeCameraViews,
  type RenderView,
} from "@gwenjs/renderer-core";
import type { GwenPluginEngine } from "@gwenjs/schema";

/** Calls per sample. The fixed bytes of one `advance` and of the measure are shared by them. */
const CALLS = 20_000;
const REPEATS = 15;
const WARMUP = 10;
/** One object per call is 16 B or more. `writeCameraViews` allocates already: it has no limit. */
const MAX_BYTES_PER_CALL = 1;

const ZOOMS = [1.3, 1.7] as const;

test("camera pose allocation", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  try {
    const { engine } = handle;
    await engine.use(RenderHostPlugin());
    await engine.use(
      ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 800, height: 600 }) }),
    );

    let loop: (() => void) | undefined;
    const slots: RenderView[] = [
      {
        viewportId: "",
        eye: "none",
        viewMatrix: new Float32Array(16),
        projectionMatrix: new Float32Array(16),
        pixelRect: { x: 0, y: 0, width: 0, height: 0 },
      },
    ];
    let steps = 0;
    const drawn: number[] = [];
    let readLoop = (): void => {};
    let writeLoop = (): void => {};
    const Rig = definePlugin({ provides: [] }, () => ({
      name: "gate:camera-pose",
      requires: { services: ["cameraManager"] },
      setup(plugin: GwenPluginEngine) {
        const cameras = plugin.inject("cameraManager");
        plugin.hooks.hook("engine:tick", () => {
          const next = steps === 0 ? 0 : 1;
          steps += 1;
          cameras.clearFrame();
          cameras.set("main", {
            worldTransform: {
              position: { x: 0.3 + next * 7.6, y: 0.6 + next * 4.5, z: 0 },
              rotation: { x: 0, y: 0, z: 0 },
            },
            projection: { type: "orthographic", zoom: ZOOMS[next], near: -1, far: 1 },
            viewportId: "main",
            active: true,
            priority: 0,
          });
        });
        readLoop = () => {
          const camera = cameras.get("main");
          if (camera === undefined) return;
          for (let i = 0; i < CALLS; i += 1) readCameraPose(plugin, camera);
        };
        writeLoop = () => {
          for (let i = 0; i < CALLS; i += 1) writeCameraViews(plugin, slots);
        };
        plugin.hooks.hook("engine:render", () => {
          loop?.();
          const camera = cameras.get("main");
          if (camera !== undefined) drawn[0] = readCameraPose(plugin, camera)[6] ?? Number.NaN;
        });
      },
    }));
    await engine.use(Rig());
    await engine.startExternal();
    await engine.advance(1 / 60);
    await engine.advance(1 / 60);
    await engine.advance(1 / 120); // no step: alpha 0.5

    /** The median bytes per call of `run`, a loop of `CALLS` calls inside one render. */
    async function perCall(run: () => void): Promise<number> {
      loop = run;
      const samples: number[] = [];
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        // A display of 1e-9 s runs no step: the alpha stays between the two steps.
        const report = await measureAllocations(() => engine.advance(1e-9), {
          warmup: WARMUP,
          ops: CALLS,
        });
        if (report.gcCount === 0) samples.push(report.bytesPerOp);
      }
      loop = undefined;
      expect(samples.length).toBeGreaterThanOrEqual(3);
      return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
    }

    const read = await perCall(readLoop);
    const write = await perCall(writeLoop);
    process.stdout.write(`readCameraPose bytes per call: ${String(read)}\n`);
    process.stdout.write(`writeCameraViews bytes per call: ${String(write)}\n`);

    expect(steps).toBe(2);
    expect(drawn[0]).toBeGreaterThan(ZOOMS[0]);
    expect(drawn[0]).toBeLessThan(ZOOMS[1]);
    expect(read).toBeLessThan(MAX_BYTES_PER_CALL);
  } finally {
    await handle.dispose();
  }
}, 300_000);
