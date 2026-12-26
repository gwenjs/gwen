/**
 * @file `readCameraPose` gives the pose a camera is drawn with: the one of its view matrix.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as rendererCore from "../src/index.js";
import {
  bareEngine,
  disposeRigs,
  makeRig,
  poseOf,
  stateOf,
  type Rig,
  type Step,
} from "./helpers/camera-rig.js";

afterEach(disposeRigs);

const round = (values: readonly number[]): number[] =>
  values.map((value) => Math.round(value * 1000) / 1000 + 0);

/** The camera the rig holds for `main`. */
function cameraOf(rig: Rig): ReturnType<typeof stateOf> {
  const camera = rig.engine.inject("cameraManager").get("main");
  if (camera === undefined) throw new Error("no camera on main");
  return camera;
}

/** `readCameraPose` itself, so two calls can be compared by reference. */
function tupleOf(...args: Parameters<typeof poseOf>): readonly number[] | undefined {
  return typeof rendererCore.readCameraPose === "function"
    ? rendererCore.readCameraPose(...args)
    : undefined;
}

const PATHS: Readonly<Record<string, (step: number) => Step>> = {
  move: (step) => ({ x: 10 * step, y: 3 * step }),
  jump: (step) => ({ x: step < 3 ? step : 1000 + step, roll: step < 3 ? 0 : 1 }),
  roll: (step) => ({ x: 20, y: 10, roll: 0.3 * step }),
  pixelPerfect: (step) => ({ x: 3.3 * step, y: 1.7 * step, roll: 0.1 * step, pixelPerfect: true }),
};

describe("readCameraPose", () => {
  it("readCameraPose equals the view matrix", async () => {
    for (const [name, path] of Object.entries(PATHS)) {
      for (const hz of [60, 120, 144]) {
        const rig = await makeRig(path);
        await rig.run((hz / 60) * 6, hz);
        const drawn = rig.frames.flatMap((frame) => {
          const view = frame.views.main;
          const pose = frame.poses.main;
          return view === undefined ? [] : [{ view, pose }];
        });
        expect(drawn.length).toBeGreaterThan(3);
        expect(
          drawn.map(({ pose }) => pose && round(pose)),
          `${name} at ${hz} Hz`,
        ).toEqual(drawn.map(({ view }) => round([view.x, view.y, view.z, 0, 0, view.roll, 1])));
      }
    }
  });

  it("with nothing to blend it gives the state", async () => {
    // Outside a render: the state, not the blend the last render drew.
    const rig = await makeRig((step) => ({ x: 10 * step }));
    await rig.run(2, 60);
    await rig.run(1, 120);
    expect(poseOf(rig.engine, cameraOf(rig))).toEqual([10, 0, 0, 0, 0, 0, 1]);
    const fraction = stateOf({ x: 10.7, y: 3.2, pixelPerfect: true });
    expect(poseOf(rig.engine, fraction)).toEqual([11, 3, 0, 0, 0, 0, 1]);

    // No fixed step.
    const variable = await makeRig((step) => ({ x: 10 * step }), { physicsHz: 0 });
    await variable.run(3, 60);
    expect(variable.frames.at(-1)?.poses.main).toEqual([20, 0, 0, 0, 0, 0, 1]);

    // No camera store.
    const bare = await bareEngine();
    expect(poseOf(bare, stateOf({ x: 7, roll: 1 }))).toEqual([7, 0, 0, 0, 0, 1, 1]);
  });

  it("the tuple is reused per engine", async () => {
    const first = await makeRig(() => ({ x: 10 }));
    const second = await makeRig(() => ({ x: 20 }));
    const bare = await bareEngine();
    for (const rig of [first, second]) await rig.run(2, 60);

    const tuple = tupleOf(first.engine, cameraOf(first));
    expect(tuple).toEqual([10, 0, 0, 0, 0, 0, 1]);
    expect(tupleOf(first.engine, cameraOf(first))).toBe(tuple);
    const other = tupleOf(second.engine, cameraOf(second));
    expect(other).not.toBe(tuple);
    const none = tupleOf(bare, stateOf({ x: 30 }));
    expect(none).not.toBe(tuple);
    expect(tupleOf(bare, stateOf({ x: 30 }))).toBe(none);
    expect([tuple?.[0], other?.[0], none?.[0]]).toEqual([10, 20, 30]);
  });
});
