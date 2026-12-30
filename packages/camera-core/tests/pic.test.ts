/**
 * @file A picture with no step that shows a camera another one hid runs the adjusters on it.
 * Real engine, the state that the renderer reads.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId, GwenEngine } from "#gwen/core";
import { defineActor, defineActorPool, useActorPool } from "#gwen/actor";
import { CoreErrorCodes, type GwenErrorPayload } from "@gwenjs/schema";
import {
  addCameraAdjuster,
  addCameraShake,
  Camera,
  CameraShake,
  OrthographicCameraPrefab,
  useCamera,
  type CameraAdjuster,
} from "../src/index.js";
import { composeShakeRotation, rotateShakeOffset } from "../src/shake-rotation.js";
import { addCamera, cameraActor, closeGames, openGame, show, untilStep } from "./helpers/place.js";
import { turn } from "./helpers/turn.js";

afterEach(closeGames);

/** Too short for a step: the next `advance` draws a picture only. */
const SHORT = 1 / 1000;

/** What the renderer reads on `main`. */
function drawn(engine: GwenEngine) {
  const state = engine.inject("cameraManager").get("main");
  if (state === undefined) throw new Error("no camera on main");
  const { position, rotation } = state.worldTransform;
  const { x, y, z } = position;
  return { x, y, z, rotX: rotation.x, rotY: rotation.y, rotZ: rotation.z };
}

/** A picture with no step, where a new lower camera takes `main`. */
async function newcomer(engine: GwenEngine, priority = -5): Promise<EntityId> {
  const id = addCamera(engine, { priority, x: 900, noPlace: 0 });
  await show(engine, 1, SHORT);
  expect(engine.frame.steps).toBe(0);
  return id;
}

/** `top` leaves and a new lower camera arrives: the camera under `top` is shown. */
async function takeover(engine: GwenEngine, top: EntityId): Promise<void> {
  engine.destroyEntity(top);
  await newcomer(engine);
}

/** A picture hides the camera of `main`, a second one shows it again. */
async function hideAndShow(engine: GwenEngine): Promise<void> {
  await takeover(engine, await newcomer(engine, 20));
}

/** The calls of an adjuster that writes `id` with `write`: the place it was given, at each one. */
function watch(engine: GwenEngine, id: EntityId, write: CameraAdjuster) {
  const given: number[] = [];
  const remove = addCameraAdjuster(engine, "watch", (camera) => {
    if (camera.cameraId !== id) return;
    given.push(camera.x);
    write(camera);
  });
  return { given, remove };
}

const addOne: CameraAdjuster = (camera) => {
  camera.x += 1;
};

/** A camera on `main` under one of priority 10, both with a place. */
function stack(engine: GwenEngine, x = 200) {
  const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
  const hidden = addCamera(engine, { priority: 5, x, noPlace: 0 });
  return { top, hidden };
}

describe("the camera that a picture shows", () => {
  it("hidden camera adjusted", async () => {
    for (const way of ["destroyed", "asleep", "inactive"]) {
      const engine = await openGame();
      const Pooled = defineActor(
        "TakeoverTop",
        OrthographicCameraPrefab,
        () => void useCamera({ projection: "orthographic", priority: 10, viewport: "main" }),
      );
      await engine.use(Pooled._plugin);
      const definition = defineActorPool(Pooled, { size: 1 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      await engine.startExternal();
      const top = pool.acquire();
      engine.addComponent(top, Camera, { x: 100, noPlace: 0 });
      const hidden = addCamera(engine, { priority: 5, x: 200.4, y: 50.4, noPlace: 0 });
      const waypoints: unknown[] = [];
      let releasing = false;
      // The pixel grid of a 2D camera package: it rounds only what is drawn.
      addCameraAdjuster(engine, "grid", (camera) => {
        if (camera.cameraId === hidden) waypoints.push(camera.waypoint);
        // A pool releases at the end of a step: the top camera is pushed, then sleeps.
        if (releasing) pool.release(top);
        releasing = false;
        if (!engine.frame.rendering) return;
        camera.x = Math.round(camera.x);
        camera.y = Math.round(camera.y);
      });
      await untilStep(engine);
      releasing = way === "asleep";
      await untilStep(engine);
      waypoints.length = 0;

      if (way === "destroyed") engine.destroyEntity(top);
      if (way === "inactive") engine.addComponent(top, Camera, { active: 0 });
      await show(engine, 1, SHORT);
      // No newcomer: the picture stays as it was.
      expect(drawn(engine).x, way).toBe(100);
      await newcomer(engine, 0);
      expect(drawn(engine), way).toMatchObject({ x: 200, y: 50 });
      expect(waypoints, way).toEqual([undefined]); // the picture that shows it
      await show(engine, 1, SHORT);
      expect(drawn(engine), way).toMatchObject({ x: 200, y: 50 });
    }
  });

  it("no drift in pictures", async () => {
    const engine = await openGame();
    const actor = await cameraActor(engine, { kind: "3d", priority: 5, noPlace: false });
    const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
    await engine.startExternal();
    const hidden = actor._plugin.spawn({ at: { x: 200, y: 40 } });
    engine.addComponent(hidden, Camera, { z: 30 });
    const { given } = watch(engine, hidden, (camera) => {
      camera.x += 1;
      camera.y += 2;
      camera.z += 3;
      camera.rotX = camera.rotZ / 2;
    });
    await untilStep(engine);
    given.length = 0;

    turn(actor, hidden, 0, 0, 0.5);
    await takeover(engine, top);
    const expected = { x: 201, y: 42, z: 33, rotX: 0.25, rotY: 0, rotZ: 0.5 };
    expect(drawn(engine)).toEqual(expected);
    await hideAndShow(engine);
    expect(drawn(engine)).toEqual(expected);
    expect(given).toEqual([200, 200]); // one for each picture that shows it
    const { rotX, rotZ } = engine.getComponent(hidden, Camera) ?? {};
    expect([rotX, rotZ]).toEqual([0.25, 0.5]);

    // A throw in such a picture: reported once, and the camera is drawn.
    const other = await openGame();
    const cameras = stack(other, 200.5);
    await other.startExternal();
    let armed = false;
    addCameraAdjuster(other, "bad", () => {
      if (armed) throw new Error("bad");
    });
    const errors: GwenErrorPayload[] = [];
    other.errors.on((event) => errors.push(event));
    await untilStep(other);
    armed = true;
    other.destroyEntity(cameras.top);
    addCamera(other, { priority: -5, noPlace: 0 }, "main");
    await show(other, 1, SHORT);
    await hideAndShow(other);
    expect(errors.map((event) => event.code)).toEqual([CoreErrorCodes.PLUGIN_RUNTIME_ERROR]);
    expect(drawn(other).x).toBe(200.5);
  });

  it("shake put once", async () => {
    for (const projectionType of [0, 1]) {
      const engine = await openGame();
      // Two cameras with one shake: the top one shows what the step put on the hidden one.
      const { top, hidden } = stack(engine);
      for (const id of [top, hidden]) {
        engine.addComponent(id, Camera, { projectionType, zoom: 2 });
        addCameraShake(engine, id, 1, { decay: 0.1, maxOffset: 10, maxAngle: 0.2 });
      }
      watch(engine, hidden, addOne);
      await engine.startExternal();
      await untilStep(engine);
      const shaken = drawn(engine);
      const dx = shaken.x - 100;
      const dy = shaken.y;
      expect(Math.min(Math.abs(dx), Math.abs(dy), Math.abs(shaken.rotZ))).toBeGreaterThan(1e-4);
      const trauma = engine.getComponent(hidden, CameraShake)?.trauma;

      const [rotX, rotY, rotZ] = projectionType === 0 ? [0, 0, 1] : [0.5, -0.25, 1];
      engine.addComponent(hidden, Camera, { rotX, rotY, rotZ });
      const move = new Float64Array(3);
      rotateShakeOffset(move, rotX, rotY, rotZ, dx, dy);
      const angles = new Float64Array(3);
      composeShakeRotation(angles, rotX, rotY, rotZ, shaken.rotX, shaken.rotY, shaken.rotZ);
      const expected = [201 + (move[0] ?? 0), move[1], move[2], angles[0], angles[1], angles[2]];
      const check = () => {
        for (const [at, value] of Object.values(drawn(engine)).entries()) {
          expect(value, `${projectionType} ${at}`).toBeCloseTo(expected[at] ?? NaN, 6);
        }
        expect(engine.getComponent(hidden, CameraShake)?.trauma).toBe(trauma);
      };

      await takeover(engine, top);
      check();
      await hideAndShow(engine);
      check();
    }
  });

  it("only a takeover adjusts", async () => {
    const engine = await openGame();
    const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
    await engine.startExternal();
    const calls: EntityId[] = [];
    addCameraAdjuster(engine, "spy", (camera) => void calls.push(camera.cameraId));
    await untilStep(engine);
    const cameras = engine.inject("cameraManager");
    const state = cameras.get("main");

    calls.length = 0;
    const low = await newcomer(engine);
    const small = addCamera(engine, { noPlace: 0 }, "minimap");
    await show(engine, 1, SHORT);
    expect(calls).toEqual([low, small]);
    expect(cameras.get("main")).toBe(state);

    calls.length = 0;
    engine.destroyEntity(top);
    const lower = await newcomer(engine, -10);
    expect([...calls].sort()).toEqual([low, lower].sort());
  });

  it("kept values follow", async () => {
    const engine = await openGame();
    // On its own viewport, with no shake: a picture reads it before the cameras with a shake.
    addCamera(engine, { noPlace: 0 }, "minimap");
    const { top, hidden } = stack(engine);
    const last = addCamera(engine, { priority: 1, x: 300, noPlace: 0 });
    for (const [id, maxOffset] of [
      [top, 20],
      [hidden, 10],
      [last, 30],
    ] as const) {
      addCameraShake(engine, id, 1, { decay: 0.1, maxOffset });
    }
    addCameraAdjuster(engine, "writer", addOne);
    await engine.startExternal();
    await untilStep(engine);
    const shaken = drawn(engine);
    const dx = shaken.x - 101;
    const dy = shaken.y;
    for (const id of [hidden, last]) engine.addComponent(id, Camera, { rotZ: 0.5 });

    const expectShake = (x: number, share: number) => {
      const move = new Float64Array(3);
      rotateShakeOffset(move, 0, 0, 0.5, dx * share, dy * share);
      expect(drawn(engine).x).toBeCloseTo(x + (move[0] ?? 0), 6);
      expect(drawn(engine).y).toBeCloseTo(move[1] ?? NaN, 6);
      expect(drawn(engine).rotZ).toBe(0.5);
    };
    await takeover(engine, top);
    expectShake(201, 0.5);
    await takeover(engine, hidden);
    expectShake(301, 1.5);
  });

  it("late adjuster waits", async () => {
    const engine = await openGame();
    const { top, hidden } = stack(engine, 200.5);
    await engine.startExternal();
    await untilStep(engine);
    const first = watch(engine, hidden, addOne);
    await takeover(engine, top);
    expect([drawn(engine).x, first.given]).toEqual([200.5, []]);

    // A step with the adjuster: the next pictures adjust the camera again.
    await untilStep(engine);
    first.given.length = 0;
    await hideAndShow(engine);
    expect([drawn(engine).x, first.given]).toEqual([201.5, [200.5]]);

    // A step with no adjuster left: what was kept before it is not used.
    first.remove();
    await untilStep(engine);
    const second = watch(engine, hidden, addOne);
    await hideAndShow(engine);
    expect([drawn(engine).x, second.given]).toEqual([200.5, []]);
  });

  it("pushed gets no shake", async () => {
    const engine = await openGame();
    const top = addCamera(engine, { priority: 10, x: 100, noPlace: 0 });
    addCameraAdjuster(engine, "writer", addOne);
    await engine.startExternal();
    await untilStep(engine);
    const pushed = addCamera(engine, { priority: 5, x: 300, noPlace: 0 });
    addCameraShake(engine, pushed, 1, { decay: 0.1, maxOffset: 40 });
    await show(engine, 1, SHORT);

    engine.addComponent(pushed, Camera, { rotZ: 0.5 });
    await takeover(engine, top);
    expect(drawn(engine)).toEqual({ x: 301, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0.5 });
  });
});
