// packages/camera-core/tests/camera-entity-zero.test.ts
/**
 * @file A camera that is entity 0 keeps its viewport when the chunk of the cameras changes size.
 * Real engine, real `CameraSystem`, two viewports.
 */

import { afterEach, expect, it } from "vitest";
import { defineComponent, Types } from "#gwen/core";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import { Camera } from "../src/components.js";
import { setCameraViewport } from "../src/engine-verbs.js";
import { addCamera, closeEngines, DT, makeEngine } from "./helpers/camera-harness.js";

/** A component added to a camera later: the camera moves to another chunk. */
const Later = defineComponent({ name: "CameraEntityZeroLater", schema: { v: Types.f32 } });

afterEach(closeEngines);

it("both viewports keep their camera when entity 0 changes chunk", async () => {
  const engine = await makeEngine();
  engine.inject("viewportManager").set("side", { x: 0, y: 0, width: 1, height: 1 });

  /** A camera at `x`: the place tells which camera a viewport shows. */
  const cameraAt = (viewport: string, x: number): EntityId => {
    const id = addCamera(engine);
    const data = engine.getComponent(id, Camera);
    if (data === undefined) throw new Error("the camera has no data");
    engine.addComponent(id, Camera, { ...data, x });
    setCameraViewport(engine, id, viewport);
    return id;
  };
  const first = cameraAt("main", 10);
  const second = cameraAt("side", 20);
  expect(entityIndex(first)).toBe(0);

  const shown = (): { main: number | undefined; side: number | undefined } => ({
    main: engine.inject("cameraManager").get("main")?.worldTransform.position.x,
    side: engine.inject("cameraManager").get("side")?.worldTransform.position.x,
  });
  const each = { main: 10, side: 20 };

  await engine.advance(DT);
  expect(shown()).toEqual(each);

  engine.addComponent(first, Later, { v: 0 });
  await engine.advance(DT);
  expect(shown()).toEqual(each);

  engine.addComponent(second, Later, { v: 0 });
  // The step of the change, then two steps after.
  for (let step = 0; step < 3; step += 1) {
    await engine.advance(DT);
    expect(shown(), `step ${String(step)}`).toEqual(each);
  }
});
