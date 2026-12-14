/**
 * @file The view of a camera is the blend of its last two fixed-step states at `frame.alpha`.
 *
 * Real engines, real `RenderHostPlugin`, real `advance`. A test plugin writes the camera state
 * of each step through the public `cameraManager` service (one `engine:tick` per step) and calls
 * `writeCameraViews` inside `engine:render`, where `frame.alpha` is the display alpha.
 * `view[12]` is `-x` while the camera has no rotation.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPlugin, GwenPluginEngine } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { RenderHostPlugin, writeCameraViews } from "../src/index.js";
import { ScreenPlugin } from "../src/screen-plugin.js";
import type { RenderView } from "../src/types.js";

/** The camera pose of one fixed step. `undefined`: no camera is pushed in that step. */
type Pose = { readonly x: number; readonly yaw?: number } | undefined;

interface Rig {
  readonly engine: GwenEngine;
  /** One entry per `engine:render`: a copy of the view matrix, `undefined` with no camera. */
  readonly renders: Array<Float32Array | undefined>;
}

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

function makeSlot(): RenderView {
  return {
    viewportId: "",
    eye: "left",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: -1, y: -1, width: -1, height: -1 },
  };
}

function rigPlugin(
  path: (step: number) => Pose,
  renders: Array<Float32Array | undefined>,
  beforeWrite: (frame: object) => void,
): GwenPlugin {
  return definePlugin({ provides: [] }, () => ({
    name: "test:camera-rig",
    requires: { services: ["cameraManager", "screenService"] },
    setup(engine: GwenPluginEngine) {
      const cameras = engine.inject("cameraManager");
      let step = 0;
      engine.hooks.hook("engine:tick", () => {
        const pose = path(step);
        step += 1;
        cameras.clearFrame();
        if (pose === undefined) return;
        cameras.set("main", {
          worldTransform: {
            position: { x: pose.x, y: 0, z: 0 },
            rotation: { x: 0, y: pose.yaw ?? 0, z: 0 },
          },
          projection: { type: "orthographic", zoom: 1, near: -1, far: 1 },
          viewportId: "main",
          active: true,
          priority: 0,
        });
      });
      engine.hooks.hook("engine:render", () => {
        beforeWrite(engine.frame);
        const slot = makeSlot();
        // The setup engine is the engine the host used: `writeCameraViews` reads it the same way.
        const written = writeCameraViews(engine, [slot]);
        renders.push(written === 0 ? undefined : Float32Array.from(slot.viewMatrix));
      });
    },
  }))();
}

async function makeRig(
  physicsHz: number,
  path: (step: number) => Pose,
  beforeWrite: (frame: object) => void = () => {},
): Promise<Rig> {
  const engine = await createEngine({ maxEntities: 32, physicsHz });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.use(ScreenPlugin());
  const renders: Array<Float32Array | undefined> = [];
  await engine.use(rigPlugin(path, renders, beforeWrite));
  await engine.startExternal();
  return { engine, renders };
}

function lastView(rig: Rig): Float32Array {
  const view = rig.renders.at(-1);
  if (view === undefined) throw new Error("the last render wrote no view");
  return view;
}

/** Camera x is 10 times the step index: 0, 10, 20, ... */
const ramp = (step: number): Pose => ({ x: 10 * step });

describe("camera interpolation", () => {
  it("view translation is the alpha blend of the two last camera positions", async () => {
    const rig = await makeRig(60, ramp);
    await rig.engine.advance(1 / 60); // step 0: x = 0
    await rig.engine.advance(1 / 60); // step 1: x = 10
    await rig.engine.advance(1 / 120); // no step, alpha 0.5
    expect(lastView(rig)[12]).toBeCloseTo(-5, 3);

    // physicsHz 0 reads the raw state of the frame, never a blend.
    const variable = await makeRig(0, ramp);
    await variable.engine.advance(1 / 60); // x = 0
    await variable.engine.advance(1 / 60); // x = 10
    await variable.engine.advance(1 / 60); // x = 20
    expect(lastView(variable)[12]).toBeCloseTo(-20, 3);

    // The first render of a camera snaps to its state.
    const first = await makeRig(60, () => ({ x: 10 }));
    await first.engine.advance(1 / 60 + 1 / 120); // one step, alpha 0.5
    expect(lastView(first)[12]).toBeCloseTo(-10, 3);
  });

  it("two engines keep separate camera histories", async () => {
    const first = await makeRig(60, (step) => ({ x: 10 * step }));
    const second = await makeRig(60, (step) => ({ x: 20 * step }));
    for (const rig of [first, second]) {
      await rig.engine.advance(1 / 60);
      await rig.engine.advance(1 / 60);
    }
    await first.engine.advance(1 / 120);
    await second.engine.advance(1 / 120);
    expect(lastView(first)[12]).toBeCloseTo(-5, 3);
    expect(lastView(second)[12]).toBeCloseTo(-10, 3);
  });

  it("a catch-up display blends the last two steps", async () => {
    const rig = await makeRig(60, ramp);
    await rig.engine.advance(1 / 60); // step 0: x = 0
    await rig.engine.advance(2 / 60 + 1 / 120); // steps 1 and 2 (x = 10, 20), alpha 0.5
    expect(lastView(rig)[12]).toBeCloseTo(-15, 3);

    // A camera that returns after a step without it snaps.
    const gap = await makeRig(60, (step) => (step === 1 ? undefined : { x: 10 * step }));
    await gap.engine.advance(1 / 60); // step 0: x = 0
    await gap.engine.advance(1 / 60); // step 1: no camera
    expect(gap.renders.at(-1)).toBeUndefined();
    await gap.engine.advance(1 / 60 + 1 / 120); // step 2: x = 20, alpha 0.5
    expect(lastView(gap)[12]).toBeCloseTo(-20, 3);

    // After the stop hook the history is gone: the next render snaps.
    const stopped = await makeRig(60, ramp);
    await stopped.engine.advance(1 / 60);
    await stopped.engine.advance(1 / 60);
    await stopped.engine.hooks.callHook("engine:stop");
    await stopped.engine.advance(1 / 120); // no step, alpha 0.5, history gone: the raw state
    expect(lastView(stopped)[12]).toBeCloseTo(-10, 3);
  });

  it("rotation blends along the shorter arc", async () => {
    const rig = await makeRig(60, (step) => ({
      x: 0,
      yaw: step === 0 ? Math.PI - 0.1 : -Math.PI + 0.1,
    }));
    await rig.engine.advance(1 / 60);
    await rig.engine.advance(1 / 60);
    await rig.engine.advance(1 / 120);
    const view = lastView(rig);
    // yaw pi: cos = -1, sin = 0. A blend through yaw 0 would give 1 and 0.
    expect(view[0]).toBeCloseTo(-1, 4);
    expect(view[2]).toBeCloseTo(0, 4);
  });

  it("a non-finite alpha is clamped", async () => {
    let forced = Number.NaN;
    const rig = await makeRig(60, ramp, (frame) => {
      Object.defineProperty(frame, "alpha", { value: forced });
    });
    await rig.engine.advance(1 / 60);
    await rig.engine.advance(1 / 60);
    // The real loop never yields these values: the render must read them as 0 or 1.
    forced = -1;
    await rig.engine.advance(1 / 120);
    expect(lastView(rig)[12]).toBeCloseTo(0, 3); // alpha -1 reads 0: the previous state, x = 0
    forced = 2;
    await rig.engine.advance(1 / 240); // still no step: 1/120 + 1/240 is below 1/60
    expect(lastView(rig)[12]).toBeCloseTo(-10, 3); // alpha 2 reads 1: the current state, x = 10
    forced = Number.NaN;
    await rig.engine.advance(1 / 480); // still no step: 7/480 is below 1/60
    expect(lastView(rig)[12]).toBeCloseTo(-10, 3); // NaN reads 1: the current state
  });
});
