/**
 * @file A follow camera keeps the mover at a constant screen offset on every display frame.
 *
 * Real engine, real `CameraSystem`, real `RenderHostPlugin`, real `advance`. At `physicsHz: 60` the
 * display runs at 120 Hz: a display frame with a step and one without alternate. The mover moves
 * 10 per step. Both its render pose (`transform:2d`) and the camera view are blends of their last
 * two steps at `frame.alpha`, so the projected position of the mover does not depend on alpha.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type GwenEngine } from "#gwen/core";
import { RenderHostPlugin, ScreenPlugin, writeCameraViews } from "@gwenjs/renderer-core";
import { getCameraStores } from "../src/camera-stores.js";
import { CameraSystem } from "../src/camera-system.js";
import { Camera, FollowTarget } from "../src/components.js";
import { makeTargets } from "./helpers/follow-target.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

describe("a follow camera at a display rate above the fixed step", () => {
  it("a follow camera keeps a constant screen offset at physicsHz 60 and 120 Hz", async () => {
    const engine = await createEngine({ maxEntities: 100, physicsHz: 60 });
    openEngines.push(engine);
    await engine.use(RenderHostPlugin());
    await engine.use(ScreenPlugin());
    await engine.use(CameraSystem());
    await engine.startExternal();

    const targets = await makeTargets(engine);
    const target = targets.spawn(0);
    let written = 0;
    engine.hooks.hook("engine:update", () => {
      written += 10;
      targets.move(target, written);
    });
    // Every field is written: a field left out stays NaN and would reach the view matrix.
    const camera = engine.createEntity();
    engine.addComponent(camera, Camera, {
      active: 1,
      priority: 0,
      x: 0,
      y: 0,
      z: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      projectionType: 0,
      zoom: 1,
      fov: 1,
      near: -1,
      far: 1,
    });
    engine.addComponent(camera, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      source: 0,
    });
    getCameraStores(engine).viewports.set(camera, "main");

    const reader = engine.inject("transform:2d");
    const ref = reader.track(target);
    const sample = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const view = {
      viewportId: "",
      eye: "none" as const,
      viewMatrix: new Float32Array(16),
      projectionMatrix: new Float32Array(16),
      pixelRect: { x: 0, y: 0, width: 0, height: 0 },
    };
    const poses: number[] = [];
    const offsets: number[] = [];
    engine.hooks.hook("engine:render", () => {
      if (writeCameraViews(engine, [view]) === 0) return;
      if (!reader.read(ref, sample)) return;
      poses.push(sample.x);
      // View x of the mover: the camera has no rotation, so view[0] is 1 and view[12] is -camera x.
      offsets.push(sample.x * (view.viewMatrix[0] ?? 0) + (view.viewMatrix[12] ?? 0));
    });

    for (let step = 0; step < 6; step += 1) await engine.advance(1 / 60); // warm up
    poses.length = 0;
    offsets.length = 0;
    for (let frame = 0; frame < 10; frame += 1) await engine.advance(1 / 120);

    expect(offsets).toHaveLength(10);
    expect(poses.at(-1)).toBeGreaterThan((poses[0] ?? 0) + 20); // the mover really moved
    const first = offsets[0] ?? Number.NaN;
    for (const offset of offsets) expect(offset).toBeCloseTo(first, 3);
  });
});
