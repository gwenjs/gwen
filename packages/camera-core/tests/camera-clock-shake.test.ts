// packages/camera-core/tests/camera-clock-shake.test.ts
/**
 * @file `clock: "real"` on one shake moves it under a hold while the follow stands still. The
 * shake under a modal scene is in `packages/integration/tests/camera-clock-scenes.test.ts`.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Camera, CameraShake } from "../src/components.js";
import { addCameraShake, setCameraFollow } from "../src/engine-verbs.js";
import { addCamera, closeEngines, makeEngine, xAfterEachFrame } from "./helpers/camera-harness.js";
import { makeTargets } from "./helpers/follow-target.js";

afterEach(closeEngines);

describe("camera shake on the real clock", () => {
  it("shake-only real clock moves under a hold", async () => {
    const engine = await makeEngine();
    const targets = await makeTargets(engine);
    const id = addCamera(engine);
    setCameraFollow(engine, id, targets.spawn(100), { lerp: 0.5 });
    await xAfterEachFrame(engine, 5);
    const followed = engine.getComponent(id, Camera)?.x ?? 0;
    expect(followed, "the follow moves the camera while the game runs").toBeGreaterThan(1);

    const trauma = (): number => engine.getComponent(id, CameraShake)?.trauma ?? -1;
    const release = engine.time.holdSimulation("game");
    addCameraShake(engine, id, 1, { clock: "real", decay: 1 });
    const held = await xAfterEachFrame(engine, 10);
    expect(new Set(held).size, "the shake moves the camera under the hold").toBeGreaterThan(1);
    expect(trauma(), "the real shake decays under the hold").toBeLessThan(1);
    expect(engine.getComponent(id, Camera)?.x, "the follow stands still").toBe(followed);

    // An omitted `clock` keeps the stored one.
    const kept = trauma();
    addCameraShake(engine, id, 0.5, { decay: 1 });
    const afterKept = trauma();
    await xAfterEachFrame(engine, 5);
    expect(trauma(), "omitted keeps real").toBeLessThan(afterKept);
    expect(afterKept).toBeGreaterThan(kept);

    // `"sim"` puts the shake back on the clock of the camera: frozen under the hold.
    addCameraShake(engine, id, 0, { clock: "sim" });
    const frozen = trauma();
    await xAfterEachFrame(engine, 5);
    expect(trauma(), "sim freezes the shake under the hold").toBe(frozen);
    release();
  });
});
