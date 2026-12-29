/**
 * @file A camera with no place (`Camera.noPlace: 1`) starts on the target that it follows. A camera
 * with a place glides from it. Real engine, real scenes, `CameraCorePlugin`; the pictures are what
 * `readCameraPose` draws in `engine:render`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "#gwen/actor";
import { unpackEntityId, type EntityId, type GwenEngine } from "#gwen/core";
import {
  Camera,
  CameraBounds,
  CameraPath,
  FollowTarget,
  OrthographicCameraPrefab,
  setCameraPath,
  useCamera,
} from "../src/index.js";
import { makeTargets } from "./helpers/follow-target.js";
import {
  addCamera,
  cameraActor,
  closeGames,
  follow,
  openGame,
  pictures,
  show,
  startLevels,
  untilStep,
} from "./helpers/place.js";

afterEach(closeGames);

/** One hero at (400, 200), one camera that follows it from the first picture. */
async function firstPictures(opts: {
  kind?: "2d" | "3d";
  physicsHz?: number;
  rate?: number;
  place?: { x: number; y: number };
  lerp?: number;
  turned?: boolean;
  held?: boolean;
}): Promise<string[]> {
  const { kind = "2d", physicsHz = 60, rate = 60, place, lerp = 0.1 } = opts;
  const engine = await openGame(physicsHz);
  const targets = await makeTargets(engine, kind);
  await engine.startExternal();
  // A quarter turn: a heading offset of (10, 0) is (0, 10) in 2D, and (0, 0, -10) on a 3D yaw.
  const turn = kind === "3d" ? { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } : Math.PI / 2;
  const hero = targets.spawn(400, 200, 0, true, opts.turned ? turn : undefined);
  await show(engine, 1); // the pose of a hero spawned by hand is read after a step
  const offset = opts.turned ? { offset: { x: 10 }, offsetSpace: "heading" as const } : {};
  const camera = addCamera(engine, {
    projectionType: kind === "3d" ? 1 : 0,
    ...(place ? { ...place, noPlace: 0 } : {}),
  });
  follow(engine, camera, hero, { lerp, ...offset });
  if (opts.held) engine.time.holdSimulation("game");
  const seen = pictures(engine);
  await show(engine, 3, 1 / rate);
  return seen;
}

/** A follow added by hand: it reads nothing before the camera does. */
function followByHand(engine: GwenEngine, camera: EntityId, hero: EntityId): void {
  const offsets = { offsetX: 0, offsetY: 0, offsetZ: 0 };
  const entityId = unpackEntityId(hero);
  engine.addComponent(camera, FollowTarget, { entityId, lerp: 0.1, ...offsets });
}

const thrice = (picture: string): string[] => [picture, picture, picture];

describe("a camera with no place", () => {
  it("no place starts on target", async () => {
    for (const kind of ["2d", "3d"] as const) {
      for (const [physicsHz, rate] of [
        [60, 60],
        [60, 144],
        [0, 60],
      ] as const) {
        expect(
          await firstPictures({ kind, physicsHz, rate }),
          `${kind} ${physicsHz}/${rate}`,
        ).toEqual(thrice("400,200"));
      }
    }
    expect(await firstPictures({ lerp: 0 }), "lerp 0").toEqual(thrice("400,200"));
    expect(await firstPictures({ held: true }), "held").toEqual(thrice("400,200"));
    // The heading of a 2D target is its rotation, of a 3D one its yaw: forward is -z.
    expect(await firstPictures({ turned: true }), "2d heading").toEqual(thrice("400,210"));
    expect(await firstPictures({ kind: "3d", turned: true }), "3d heading").toEqual(
      thrice("400,200,-10"),
    );
    // A camera with a place keeps it and glides, as before.
    expect((await firstPictures({ place: { x: 100, y: 200 } }))[0]).toBe("130,200");

    for (const kind of ["2d", "3d"] as const) {
      for (const rate of [60, 144]) {
        const engine = await openGame();
        const targets = await makeTargets(engine, kind);
        const camera = await cameraActor(engine, { kind });
        const scenes = await startLevels(engine, targets, [
          { name: "Meadow", camera, hero: { x: 400, y: 200 } },
          { name: "Cave", camera, hero: { x: 2000, y: 100 } },
        ]);
        const seen = pictures(engine);
        await show(engine, 3, 1 / rate);
        expect(seen, `${kind} first level at ${rate}`).toEqual(thrice("400,200"));
        await scenes.navigator().replace("Cave");
        seen.length = 0;
        await show(engine, 3, 1 / rate);
        expect(seen, `${kind} after replace at ${rate}`).toEqual(thrice("2000,100"));
      }
    }

    // Two engines, one frame each in turn.
    const games = [];
    for (const x of [400, -300]) {
      const engine = await openGame();
      const targets = await makeTargets(engine);
      await engine.startExternal();
      const hero = targets.spawn(x, 50);
      await show(engine, 1);
      follow(engine, addCamera(engine), hero);
      games.push({ engine, seen: pictures(engine) });
    }
    for (let frame = 0; frame < 3; frame += 1) {
      for (const { engine } of games) await engine.advance(1 / 144);
    }
    expect(games.map((game) => game.seen)).toEqual([thrice("400,50"), thrice("-300,50")]);
  });

  it("first Ok jumps", async () => {
    for (const kind of ["2d", "3d"] as const) {
      const engine = await openGame();
      const targets = await makeTargets(engine, kind);
      const camera = addCamera(engine, { projectionType: kind === "3d" ? 1 : 0, x: 7, y: 8 });
      await engine.startExternal();
      // Another hero installs the history: a hero born in a step is `Pending` until the next one.
      targets.spawn(1, 1);
      await show(engine, 1);
      let born = false;
      engine.hooks.hook("engine:update", () => {
        if (born) return;
        born = true;
        followByHand(engine, camera, targets.spawn(400, 200, 0, false));
      });
      const seen = pictures(engine);
      await show(engine, 1);
      expect(seen, kind).toEqual(["7,8"]);
      expect(engine.getComponent(camera, Camera)?.noPlace, kind).toBe(1);
      await show(engine, 2);
      expect(seen.slice(1), kind).toEqual(["400,200", "400,200"]);
      expect(engine.getComponent(camera, Camera)?.noPlace, kind).toBe(0);
    }

    // A picture with no step that reads `Pending` does not push the camera.
    const engine = await openGame();
    const targets = await makeTargets(engine);
    const camera = addCamera(engine);
    await engine.startExternal();
    followByHand(engine, camera, targets.spawn(400, 200, 0, false));
    const seen = pictures(engine);
    await show(engine, 1, 1 / 1000);
    expect(seen).toEqual(["none"]);
    await show(engine, 2);
    expect(seen.at(-1)).toBe("400,200");
  });

  it("glides next", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    const camera = addCamera(engine);
    await engine.startExternal();
    const hero = targets.spawn(400, 200);
    follow(engine, camera, hero);
    const seen = pictures(engine);
    await show(engine, 1);
    targets.move(hero, 500, 200);
    await show(engine, 3);
    follow(engine, camera, targets.spawn(600, 200));
    await show(engine, 2);
    // At 60 pictures for 60 steps a picture draws the step before the last one.
    const glide = ["410,200", "419,200", "427.1,200", "444.4,200"];
    expect(seen).toEqual(["400,200", "400,200", ...glide]);
  });

  it("in bounds", async () => {
    for (const rate of [60, 144]) {
      const engine = await openGame();
      const targets = await makeTargets(engine);
      await engine.startExternal();
      const hero = targets.spawn(400, 200);
      await show(engine, 1);
      const camera = addCamera(engine);
      const max = { maxX: 300, maxY: 150, maxZ: 0 };
      engine.addComponent(camera, CameraBounds, { minX: -300, minY: -300, minZ: 0, ...max });
      follow(engine, camera, hero);
      const seen = pictures(engine);
      await show(engine, 3, 1 / rate);
      expect(seen, `at ${rate}`).toEqual(thrice("300,150"));
      expect(engine.getComponent(camera, Camera)?.x).toBe(300);
    }
  });

  it("moves give a place", async () => {
    for (const kind of ["2d", "3d"] as const) {
      const engine = await openGame();
      const targets = await makeTargets(engine, kind);
      const actor = await cameraActor(engine, { kind });
      await engine.startExternal();
      const moved = actor._plugin.spawn({ at: { x: 100, y: 200 } });
      expect(engine.getComponent(moved, Camera)?.noPlace, `${kind} setPosition`).toBe(0);
      follow(engine, moved, targets.spawn(400, 200));
      const seen = pictures(engine);
      await show(engine, 1);
      expect(seen, kind).toEqual(["130,200"]);
    }

    // Both writes of a path: the jump to a waypoint (duration 0) and the way to it (duration 1).
    for (const [duration, at, then] of [
      [0, "50,60", "85,74"],
      [1, "0.8,1", "40.8,20.9"],
    ] as const) {
      const engine = await openGame();
      const targets = await makeTargets(engine);
      const camera = addCamera(engine);
      await engine.startExternal();
      const waypoints = [{ position: { x: 50, y: 60, z: 0 }, duration }];
      setCameraPath(engine, camera, { waypoints, elapsed: 0, opts: {} });
      engine.addComponent(camera, CameraPath, { index: 0, progress: 0 });
      const seen = pictures(engine);
      await show(engine, 1);
      expect(seen, `path ${duration}`).toEqual([at]);
      expect(engine.getComponent(camera, Camera)?.noPlace, `path ${duration}`).toBe(0);
      follow(engine, camera, targets.spawn(400, 200));
      await show(engine, 2);
      expect(seen[2], `path ${duration}`).toBe(then);
    }
  });

  it("prefab asks none", async () => {
    for (const kind of ["2d", "3d"] as const) {
      for (const [noPlace, stored, first] of [
        [false, 0, "40,20"],
        [true, 1, "400,200"],
      ] as const) {
        const engine = await openGame();
        const targets = await makeTargets(engine, kind);
        const actor = await cameraActor(engine, { kind, noPlace });
        await engine.startExternal();
        const camera = actor._plugin.spawn({});
        expect(engine.getComponent(camera, Camera)?.noPlace, `${kind} ${noPlace}`).toBe(stored);
        follow(engine, camera, targets.spawn(400, 200));
        const seen = pictures(engine);
        await show(engine, 1);
        expect(seen, `${kind} ${noPlace}`).toEqual([first]);
      }
    }

    // A pooled camera asks again each time its slot is acquired.
    const engine = await openGame();
    const targets = await makeTargets(engine);
    const Pooled = defineActor(
      "PlacePooledCamera",
      definePrefab([OrthographicCameraPrefab, { def: Camera, defaults: { noPlace: 1 } }]),
      () => void useCamera({ projection: "orthographic" }),
    );
    await engine.use(Pooled._plugin);
    const definition = defineActorPool(Pooled, { size: 1 });
    await engine.use(definition.plugin);
    const pool = engine.run(() => useActorPool(definition));
    await engine.startExternal();
    const seen = pictures(engine);
    const jumps: unknown[] = [];
    for (const x of [400, -300]) {
      const camera = pool.acquire();
      jumps.push(engine.getComponent(camera, Camera)?.noPlace);
      follow(engine, camera, targets.spawn(x, 200));
      await show(engine, 2);
      jumps.push(seen.at(-1));
      pool.release(camera);
      await show(engine, 2);
    }
    expect(jumps).toEqual([1, "400,200", 1, "-300,200"]);
  });

  it("sleep keeps place", async () => {
    for (const rate of [60, 144]) {
      const engine = await openGame();
      const targets = await makeTargets(engine);
      const camera = await cameraActor(engine);
      const scenes = await startLevels(engine, targets, [
        { name: "Town", camera, hero: { x: 400, y: 200 }, keepAlive: true },
        { name: "House", camera, hero: { x: 2000, y: 100 } },
      ]);
      const town = scenes.entered.get("Town");
      const seen = pictures(engine);
      await show(engine, 3, 1 / rate);
      expect(seen, `at ${rate}`).toEqual(thrice("400,200"));

      // The hero is elsewhere when Town wakes: the camera glides from its kept place.
      await scenes.navigator().push("House");
      await show(engine, 3, 1 / rate);
      await scenes.navigator().back();
      if (town?.hero === undefined) throw new Error("Town has no hero");
      targets.move(town.hero, 500, 200);
      expect(engine.getComponent(town.camera, Camera)?.x, `asleep at ${rate}`).toBe(400);
      await untilStep(engine);
      expect(engine.getComponent(town.camera, Camera)?.x, `woken at ${rate}`).toBeCloseTo(410, 3);

      // `active` 0 then 1: the same.
      const handle = camera._instances.get(town.camera)?.api?.camera;
      handle?.setActive(false);
      await show(engine, 3, 1 / rate);
      targets.move(town.hero, 900, 200);
      const kept = engine.getComponent(town.camera, Camera)?.x ?? Number.NaN;
      handle?.setActive(true);
      await untilStep(engine);
      const glided = kept + (900 - kept) * 0.1;
      expect(engine.getComponent(town.camera, Camera)?.x, `active at ${rate}`).toBeCloseTo(
        glided,
        3,
      );
      expect(engine.getComponent(town.camera, Camera)?.noPlace).toBe(0);
    }
  });
});
