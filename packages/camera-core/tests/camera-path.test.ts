/** @file A path plays every field of its waypoints, from the values its segment started with. */

import { afterEach, describe, expect, it } from "vitest";
import { wrapAngle } from "@gwenjs/math";
import type { EntityId, GwenEngine } from "#gwen/core";
import { Camera, CameraBounds, CameraPath } from "../src/components.js";
import type { CameraWaypoint, EasingName } from "../src/types.js";
import { addCamera, closeEngines, makeEngine } from "./helpers/camera-harness.js";
import { STEP, cameraOf, play, start, steps, to } from "./helpers/camera-path.js";

afterEach(closeEngines);

function addPerspective(engine: GwenEngine): EntityId {
  const id = addCamera(engine);
  engine.addComponent(id, Camera, { projectionType: 1, fov: 1 });
  return id;
}

/** The share of the way at a quarter and at half of a segment. */
const CURVES: readonly (readonly [EasingName, number, number])[] = [
  ["linear", 0.25, 0.5],
  ["easeIn", 0.0625, 0.25],
  ["easeOut", 0.4375, 0.75],
  ["easeInOut", 0.125, 0.5],
  ["easeInQuad", 0.0625, 0.25],
  ["easeOutQuad", 0.4375, 0.75],
  ["easeInOutQuad", 0.125, 0.5],
  ["easeInCubic", 0.015625, 0.125],
  ["easeOutCubic", 0.578125, 0.875],
  ["easeInOutCubic", 0.0625, 0.5],
];

describe("CameraSystem — a path plays its waypoints", () => {
  it("each easing name follows its curve", async () => {
    const engine = await makeEngine();
    const cameras = CURVES.map(([easing]) => {
      const id = addCamera(engine);
      play(engine, id, [to(64, { easing })]);
      return id;
    });

    await steps(engine, 1);
    const quarter = cameras.map((id) => cameraOf(engine, id).x);
    await steps(engine, 1);
    const places = cameras.map((id, i) => [CURVES[i]?.[0], quarter[i], cameraOf(engine, id).x]);

    expect(places).toEqual(CURVES.map(([name, a, b]) => [name, 64 * a, 64 * b]));
  });

  it("linear speed with no easing", async () => {
    const engine = await makeEngine();
    // What plain JavaScript can give: a name that no type knows.
    const unknown: CameraWaypoint = JSON.parse(
      '{"position":{"x":64,"y":0,"z":0},"duration":0.0625,"easing":"bounce"}',
    );
    const plain = addCamera(engine);
    const odd = addCamera(engine);
    const nudged = addCamera(engine);
    play(engine, plain, [to(64)]);
    play(engine, odd, [unknown]);
    const data = play(engine, nudged, [to(64)]);
    const places: number[][] = [];

    for (let frame = 0; frame < 4; frame += 1) {
      data.elapsed ||= Number.MIN_VALUE; // what camera3D writes before each pass
      await steps(engine, 1);
      places.push([plain, odd, nudged].map((id) => cameraOf(engine, id).x));
    }

    expect(places).toEqual([16, 32, 48, 64].map((x) => [x, x, x]));

    // At most one waypoint per step: the time left over is dropped, the third segment starts anew.
    const short = addCamera(engine);
    play(engine, short, [to(32, { duration: STEP / 4 }), to(64, { duration: STEP / 4 }), to(128)]);
    const reached: number[] = [];

    for (let frame = 0; frame < 3; frame += 1) {
      await steps(engine, 1);
      reached.push(cameraOf(engine, short).x);
    }

    expect(reached).toEqual([32, 64, 80]);
  });

  it("rotation turns the short way", async () => {
    const engine = await makeEngine();
    const id = addPerspective(engine);
    engine.addComponent(id, Camera, { rotX: 3.1, rotY: -3.1, rotZ: 3.1 });
    const rotation = { x: -3.1, y: 3.1, z: -3.1 };
    play(engine, id, [
      to(64, { rotation, easing: "easeIn", zoom: 3, fov: 2 }),
      to(128, { duration: 2 * STEP, lookAt: { x: 0, y: 0, z: 0 }, rotation: { x: 1, y: 1, z: 1 } }),
    ]);
    const turned = () => {
      const { rotX, rotY, rotZ } = cameraOf(engine, id);
      return [rotX, rotY, rotZ];
    };
    const exact = [rotation.x, rotation.y, rotation.z].map(Math.fround);

    await steps(engine, 2);
    const half = turned();
    // A quarter of the way at half of an `easeIn`, past PI and not through 0.
    const part = (Math.PI * 2 - 6.2) * 0.25;
    expect(half[0]).toBeCloseTo(3.1 + part, 5);
    expect(half[1]).toBeCloseTo(-3.1 - part, 5);
    expect(half[2]).toBeCloseTo(3.1 + part, 5);
    await steps(engine, 2);
    expect(turned()).toEqual(exact);
    await steps(engine, 2);
    expect(turned()).toEqual(exact);
    const pushed = engine.inject("cameraManager").get("main")?.worldTransform.rotation;
    expect([pushed?.x, pushed?.y, pushed?.z]).toEqual(exact);

    // Differences of exactly PI and -PI both turn negative, and whole turns are dropped.
    const goals = [
      { x: Math.PI, y: -Math.PI, z: 3 * Math.PI * 2 + 0.5 },
      { x: -2 * Math.PI * 2 - 1, y: 5 * Math.PI * 2 + 3, z: -3 * Math.PI },
    ];
    const spun = goals.map((goal) => {
      const camera = addCamera(engine);
      play(engine, camera, [to(0, { rotation: goal })]);
      return camera;
    });
    await steps(engine, 2);
    const halves = spun.map((camera) => {
      const { rotX, rotY, rotZ } = cameraOf(engine, camera);
      return [rotX, rotY, rotZ];
    });
    const half0 = (angle: number) => Math.fround(wrapAngle(angle) * 0.5);
    expect(halves).toEqual(goals.map(({ x, y, z }) => [half0(x), half0(y), half0(z)]));
    const back = Math.fround(-Math.PI / 2);
    expect(halves[0]?.slice(0, 2)).toEqual([back, back]);
  });

  it("zoom and fov follow the easing", async () => {
    const engine = await makeEngine();
    const flat = addCamera(engine);
    engine.addComponent(flat, Camera, { fov: 1 });
    const deep = addPerspective(engine);
    play(engine, flat, [to(0, { zoom: 3, fov: 2, easing: "easeIn" })]);
    play(engine, deep, [to(0, { zoom: 3, fov: 2, easing: "easeIn" })]);
    const lenses = () =>
      [flat, deep].map((id) => [cameraOf(engine, id).zoom, cameraOf(engine, id).fov]);

    await steps(engine, 2);
    expect(lenses()).toEqual([
      [1.5, 1],
      [1, 1.25],
    ]);
    await steps(engine, 2);
    expect(lenses()).toEqual([
      [3, 1],
      [1, 2],
    ]);

    // The bounds of the same step keep the view at the new zoom inside them.
    const sized = await makeEngine({ size: { width: 800, height: 600 } });
    const held = addCamera(sized);
    sized.addComponent(held, CameraBounds, {
      minX: -500,
      maxX: 500,
      minY: -1000,
      maxY: 1000,
      minZ: -100,
      maxZ: 100,
    });
    await sized.startExternal(); // the size of the screen is read when the engine starts
    play(sized, held, [to(1000, { duration: 0, zoom: 2 })]);
    await sized.advance(1 / 60);
    // Half of the view of 800 pixels at a zoom of 2 is 200.
    expect(cameraOf(sized, held).x).toBe(300);
  });

  it("a field left out stays", async () => {
    const engine = await makeEngine();
    const flat = addCamera(engine);
    const deep = addPerspective(engine);
    const rotation = { x: 0, y: 0, z: 0.5 };
    for (const id of [flat, deep]) {
      play(engine, id, [to(64, { duration: 2 * STEP, rotation, zoom: 3, fov: 2 }), to(128)]);
    }
    const values = () => [
      cameraOf(engine, flat).zoom,
      cameraOf(engine, flat).rotZ,
      cameraOf(engine, deep).fov,
      cameraOf(engine, deep).rotZ,
    ];

    await steps(engine, 4);
    expect(values()).toEqual([3, 0.5, 2, 0.5]);
    engine.addComponent(flat, Camera, { zoom: 5, rotZ: 0.25 });
    engine.addComponent(deep, Camera, { fov: 1.5, rotZ: 0.75 });
    await steps(engine, 2);
    expect(values()).toEqual([5, 0.25, 1.5, 0.75]);

    // In one pass, after cameras that had every field: the next ones keep their own.
    const pair = () => [addCamera(engine), addPerspective(engine)];
    const held = { rotX: 0.125, rotY: 0.25, rotZ: 0.375, zoom: 1.5, fov: 1.25 };
    for (const id of pair()) play(engine, id, [to(64, { rotation, zoom: 3, fov: 2 })]);
    const bare = pair();
    const looking = pair();
    for (const id of [...bare, ...looking]) engine.addComponent(id, Camera, held);
    for (const id of bare) play(engine, id, [to(64)]);
    for (const id of looking) {
      play(engine, id, [to(64, { rotation, lookAt: { x: 0, y: 0, z: 0 } })]);
    }
    const kept = () =>
      [...bare, ...looking].map((id) => {
        const { rotX, rotY, rotZ, zoom, fov } = cameraOf(engine, id);
        return { rotX, rotY, rotZ, zoom, fov };
      });
    await steps(engine, 2);
    expect(kept()).toEqual([held, held, held, held]);
    await steps(engine, 2);
    expect(kept()).toEqual([held, held, held, held]);
  });

  it("each path and engine starts anew", async () => {
    const one = await makeEngine();
    const two = await makeEngine();
    const first = addCamera(one);
    const second = addCamera(two);
    two.addComponent(second, Camera, { zoom: 3 });
    expect(second).toBe(first);
    play(one, first, [to(0, { zoom: 5 })]);
    play(two, second, [to(0, { zoom: 5 })]);
    for (let frame = 0; frame < 2; frame += 1) {
      await steps(one, 1);
      await steps(two, 1);
    }
    expect([cameraOf(one, first).zoom, cameraOf(two, second).zoom]).toEqual([3, 4]);

    // A new path on the camera, in the middle of a segment.
    play(one, first, [to(0, { zoom: 9 })]);
    await steps(one, 1);
    expect(cameraOf(one, first).zoom).toBe(4.5);

    // The same object, set again.
    const data = play(one, first, [to(0, { zoom: 8.5 })]);
    await steps(one, 2);
    data.elapsed = 0;
    start(one, first, data);
    await steps(one, 1);
    expect(cameraOf(one, first).zoom).toBe(7);

    // The next lap of one waypoint.
    play(one, first, [to(0, { zoom: 5 })], { loop: true });
    await steps(one, 4);
    one.addComponent(first, Camera, { zoom: 1 });
    await steps(one, 1);
    expect(cameraOf(one, first).zoom).toBe(2);

    // An index written by hand: the place from the waypoint before, the zoom from the camera.
    const walker = addCamera(one);
    play(one, walker, [to(64, { duration: 8 * STEP }), to(128, { zoom: 9 })]);
    await steps(one, 1);
    one.addComponent(walker, Camera, { zoom: 3 });
    one.addComponent(walker, CameraPath, { index: 1 });
    await steps(one, 1);
    expect([cameraOf(one, walker).x, cameraOf(one, walker).zoom]).toEqual([96, 6]);

    // A new camera in the slot of a destroyed one.
    const gone = addCamera(one);
    const shared = play(one, gone, [to(0, { zoom: 5 })]);
    await steps(one, 2);
    one.destroyEntity(gone);
    const next = addCamera(one);
    one.addComponent(next, Camera, { zoom: 2 });
    shared.elapsed = 0;
    start(one, next, shared);
    await steps(one, 1);
    expect(cameraOf(one, next).zoom).toBe(2.75);

    // Two engines that play different paths in turn, each from its own start.
    const left = addCamera(one);
    const right = addCamera(two);
    two.addComponent(right, Camera, { x: 1000, rotZ: 1, zoom: 2 });
    play(one, left, [to(64, { rotation: { x: 0, y: 0, z: 0.5 }, zoom: 5 })]);
    play(two, right, [to(1256, { rotation: { x: 0.25, y: 0, z: 0 }, zoom: 4 })]);
    const shown = (engine: GwenEngine, id: EntityId) => {
      const { x, rotX, rotZ, zoom } = cameraOf(engine, id);
      return [x, rotX, rotZ, zoom];
    };
    for (let frame = 0; frame < 2; frame += 1) {
      await steps(one, 1);
      await steps(two, 1);
    }
    expect([shown(one, left), shown(two, right)]).toEqual([
      [32, 0, 0.25, 3],
      [1128, 0.125, 0.5, 3],
    ]);
  });

  it("duration 0 jumps every field", async () => {
    const engine = await makeEngine();
    const flat = addCamera(engine);
    const deep = addPerspective(engine);
    const rotation = { x: 0.25, y: 0.5, z: 0.75 };
    for (const id of [flat, deep]) {
      play(engine, id, [to(64, { duration: 0, rotation, zoom: 3, fov: 2 })]);
    }

    await steps(engine, 1);

    const values = [flat, deep].map((id) => {
      const { x, rotX, rotY, rotZ, zoom, fov } = cameraOf(engine, id);
      return { x, rotX, rotY, rotZ, zoom, fov };
    });
    const turned = { x: 64, rotX: 0.25, rotY: 0.5, rotZ: 0.75 };
    expect(values).toEqual([
      { ...turned, zoom: 3, fov: 0 },
      { ...turned, zoom: 1, fov: 2 },
    ]);
  });

  it("no time moves and calls nothing", async () => {
    const engine = await makeEngine();
    const calls: string[] = [];
    const running = addCamera(engine);
    play(engine, running, [to(64, { zoom: 5 })]);
    await steps(engine, 1);

    engine.timeScale = 0;
    const waiting = addCamera(engine);
    play(engine, waiting, [to(64, { zoom: 5 })]);
    const due = addCamera(engine);
    const data = play(engine, due, [to(64)], {
      onWaypoint: (index) => calls.push(`waypoint ${index}`),
      onComplete: () => calls.push("done"),
    });
    data.elapsed = 1; // past its end, and still no step has time
    await steps(engine, 1);

    const { x, zoom } = cameraOf(engine, running);
    expect({ x, zoom, due: cameraOf(engine, due).x, calls }).toEqual({
      x: 16,
      zoom: 2,
      due: 0,
      calls: [],
    });
    // The game moves a camera whose first step had no time: the segment starts from there.
    engine.addComponent(waiting, Camera, { x: 32, zoom: 2 });
    engine.timeScale = 1;
    await steps(engine, 1);
    expect([cameraOf(engine, waiting).x, cameraOf(engine, waiting).zoom]).toEqual([40, 2.75]);
  });
});
