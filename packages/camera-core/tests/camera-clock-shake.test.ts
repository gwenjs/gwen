// packages/camera-core/tests/camera-clock-shake.test.ts
/**
 * @file The real clock of a shake: a 1 s shake under a modal ends in 1 s of real time whatever the
 * frame rate, and `clock: "real"` on one shake moves it under a hold while the follow stands still.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Camera, CameraShake } from "../src/components.js";
import { addCameraShake, setCameraFollow } from "../src/engine-verbs.js";
import {
  cameraScene,
  enterScene,
  idOf,
  makeSceneEngine,
  navigatorOf,
} from "./helpers/camera-scenes.js";
import {
  addCamera,
  closeEngines,
  makeEngine,
  positionOf,
  xAfterEachFrame,
} from "./helpers/camera-harness.js";
import { makeTargets } from "./helpers/follow-target.js";

afterEach(closeEngines);

/** Frames of `1 / fps` in which the pushed camera is off its rest position, until it is back. */
async function shakingFrames(
  engine: Awaited<ReturnType<typeof makeSceneEngine>>,
  fps: number,
): Promise<number> {
  let shaking = 0;
  for (let frame = 0; frame < 3 * fps; frame += 1) {
    await engine.advance(1 / fps);
    if (positionOf(engine).x !== 0) shaking += 1;
  }
  return shaking;
}

describe("camera shake on the real clock", () => {
  it("real shake under a modal lasts 0.97-1.0 s at 30, 60, 144 fps", async () => {
    const lasted: Record<number, number> = {};
    for (const fps of [30, 60, 144]) {
      const engine = await makeSceneEngine({ physicsHz: 60 });
      const level = await cameraScene(engine, "Level", undefined);
      const pause = await cameraScene(engine, "Pause", { overlay: "modal" }, { priority: 10 });
      await enterScene(engine, "Level", level.scene, pause.scene);
      await navigatorOf(engine).push("Pause");
      await engine.advance(1 / fps);
      expect(engine.time.simulationPaused).toBe(true);

      addCameraShake(engine, idOf(pause.made), 1, { decay: 1 });
      lasted[fps] = (await shakingFrames(engine, fps)) / fps;
    }

    for (const fps of [30, 60, 144]) {
      expect(lasted[fps], `${fps} fps`).toBeGreaterThanOrEqual(0.97);
      expect(lasted[fps], `${fps} fps`).toBeLessThanOrEqual(1);
    }
  });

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
