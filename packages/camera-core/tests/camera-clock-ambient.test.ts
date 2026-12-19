// packages/camera-core/tests/camera-clock-ambient.test.ts
/**
 * @file The clock a camera takes from the scene that makes it: real inside a modal scene, sim
 * elsewhere, and the `clock` option of the camera wins over the scene.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneOptions } from "@gwenjs/schema";
import { readClock } from "./helpers/clock-api.js";
import {
  cameraScene,
  enterScene,
  idOf,
  makeSceneEngine,
  navigatorOf,
} from "./helpers/camera-scenes.js";
import { closeEngines } from "./helpers/camera-harness.js";

afterEach(closeEngines);

type Clock = ReturnType<typeof readClock>;

/** The clock of the camera of a normal `Level` scene, and of the one the pushed `Over` scene made. */
async function clocksOf(
  over: GwenSceneOptions | undefined,
  camera: Parameters<typeof cameraScene>[3] = {},
): Promise<{ level: Clock; over: Clock }> {
  const engine = await makeSceneEngine();
  const level = await cameraScene(engine, "Level", undefined);
  const overlay = await cameraScene(engine, "Over", over, camera);
  await enterScene(engine, "Level", level.scene, overlay.scene);
  await navigatorOf(engine).push("Over");
  return {
    level: readClock(engine, idOf(level.made)),
    over: readClock(engine, idOf(overlay.made)),
  };
}

describe("ambient camera clock", () => {
  it("modal reads real, normal reads sim", async () => {
    expect(await clocksOf({ overlay: "modal" })).toEqual({ level: "sim", over: "real" });
  });

  it("passthrough, scene sim, explicit options", async () => {
    expect(await clocksOf({ overlay: "passthrough" })).toEqual({ level: "sim", over: "sim" });
    expect(await clocksOf({ overlay: "modal", clock: "sim" })).toEqual({
      level: "sim",
      over: "sim",
    });
    // An explicit `"sim"` wins over a modal scene.
    expect(await clocksOf({ overlay: "modal" }, { clock: "sim" })).toEqual({
      level: "sim",
      over: "sim",
    });
    // An explicit `"real"` wins over a normal scene.
    expect(await clocksOf({ overlay: "passthrough" }, { clock: "real" })).toEqual({
      level: "sim",
      over: "real",
    });
  });
});
