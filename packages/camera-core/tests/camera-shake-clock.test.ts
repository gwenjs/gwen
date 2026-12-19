// packages/camera-core/tests/camera-shake-clock.test.ts
/**
 * @file The shake noise runs on simulation seconds: a stopped clock (`timeScale` 0, a hold) freezes
 * the offset and the trauma, and 60 Hz frames read the seeds they read before.
 */

import { afterEach, describe, expect, it } from "vitest";
import { CameraShake } from "../src/components.js";
import { addCamera, closeEngines, makeEngine, xAfterEachFrame } from "./helpers/camera-harness.js";

// Recorded on base 30082f3ce, seed 1 and seed 60 (trauma 1, maxX 10).
const RECORDED_FRAME_1 = -8.536594409497999;
const RECORDED_FRAME_60 = 8.933004768675358;

afterEach(closeEngines);

describe("CameraSystem — shake clock", () => {
  it("a shake at timeScale 0 gives one distinct offset over 60 frames", async () => {
    const engine = await makeEngine();
    addCamera(engine, { shake: { trauma: 1, decay: 0 } });
    engine.timeScale = 0;

    const xs = await xAfterEachFrame(engine, 60);

    expect(new Set(xs).size).toBe(1);
    expect(xs[0]).not.toBe(0);
  });

  it("a shake under holdSimulation keeps one offset and its trauma, then decays after release", async () => {
    const engine = await makeEngine();
    const id = addCamera(engine, { shake: { trauma: 1, decay: 6 } });
    const releaseFirst = engine.time.holdSimulation("game");
    const releaseSecond = engine.time.holdSimulation("game");

    const held = await xAfterEachFrame(engine, 10);
    expect(new Set(held).size).toBe(1);
    expect(held[0]).not.toBe(0);
    expect(engine.getComponent(id, CameraShake)?.trauma).toBe(1);

    releaseFirst();
    const stillHeld = await xAfterEachFrame(engine, 10);
    expect(stillHeld).toEqual(held);
    expect(engine.getComponent(id, CameraShake)?.trauma).toBe(1);

    releaseSecond();
    await xAfterEachFrame(engine, 20);
    expect(engine.getComponent(id, CameraShake)?.trauma).toBe(0);
  });

  it("a shake at 60 Hz gives the recorded offsets at frames 1 and 60 and one offset once the scale is 0", async () => {
    const engine = await makeEngine();
    addCamera(engine, { shake: { trauma: 1, decay: 0 } });

    const first = await xAfterEachFrame(engine, 60);
    expect(first[0]).toBe(RECORDED_FRAME_1);
    expect(first[59]).toBeCloseTo(RECORDED_FRAME_60, 9);

    engine.timeScale = 0;
    const stopped = await xAfterEachFrame(engine, 5);
    expect(new Set(stopped).size).toBe(1);
    expect(stopped[0]).not.toBe(first[59]);
  });
});
