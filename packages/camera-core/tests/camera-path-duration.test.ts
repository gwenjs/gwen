// packages/camera-core/tests/camera-path-duration.test.ts
/**
 * @file A path waypoint of duration 0 or less never gives NaN: it jumps on the first step that has
 * time, and holds the camera on a step that has none.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import type { EntityId } from "@gwenjs/schema";
import { setCameraPath } from "../src/engine-verbs.js";
import { addCamera, closeEngines, makeEngine, positionOf, DT } from "./helpers/camera-harness.js";

afterEach(closeEngines);

async function pathCamera(duration: number): Promise<{ engine: GwenEngine; id: EntityId }> {
  const engine = await makeEngine();
  const id = addCamera(engine, { path: true });
  setCameraPath(engine, id, {
    waypoints: [{ position: { x: 100, y: 50, z: 7 }, duration }],
    opts: {},
    elapsed: 0,
  });
  return { engine, id };
}

describe("CameraSystem — path duration", () => {
  it("a waypoint of duration 0 stays finite at dt 0 and jumps at dt above 0", async () => {
    const { engine } = await pathCamera(0);
    engine.timeScale = 0;

    await engine.advance(DT);
    const held = positionOf(engine);
    expect(held).toEqual({ x: 0, y: 0, z: 0 });

    engine.timeScale = 1;
    await engine.advance(DT);
    expect(positionOf(engine)).toEqual({ x: 100, y: 50, z: 7 });

    const negative = await pathCamera(-1);
    await negative.engine.advance(DT);
    expect(positionOf(negative.engine)).toEqual({ x: 100, y: 50, z: 7 });
  });
});
