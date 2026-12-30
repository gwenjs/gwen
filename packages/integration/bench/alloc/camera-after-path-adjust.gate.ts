/** @file With a camera adjuster, a step costs no more memory once a camera path has played. */
import { expect, test } from "vitest";
import { addCameraAdjuster } from "@gwenjs/camera-core";
import { expectNoCostAfterPaths } from "./camera-after-path-game.js";

test("an adjuster adds nothing to a step after a played path", async () => {
  let calls = 0;
  await expectNoCostAfterPaths("with an adjuster", (handle) => {
    // Writes the six numbers, none of them whole.
    addCameraAdjuster(handle.engine, "gate", (camera) => {
      calls += 1;
      camera.x += 0.5;
      camera.y = camera.x * 0.25;
      camera.z = camera.y + 0.125;
      camera.rotX = camera.z * 0.001;
      camera.rotY = camera.x * 0.001;
      camera.rotZ = 0.5;
    });
  });
  expect(calls).toBeGreaterThan(0);
}, 300_000);
