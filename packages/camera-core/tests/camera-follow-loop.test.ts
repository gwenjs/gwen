/**
 * @file A follow target made or destroyed in an open chunk loop, where core holds back creates and
 * destroys (#2351). Real engine, real `CameraSystem`, real `advance`, targets made by `defineActor`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type EntityId, type GwenEngine } from "#gwen/core";
import { GwenError } from "@gwenjs/schema";
import { addCameraAdjuster } from "../src/adjust.js";
import { Camera, CameraPath, FollowTarget } from "../src/components.js";
import {
  getCameraFollow,
  getCameraPath,
  setCameraFollow,
  setCameraPath,
  setCameraViewport,
} from "../src/index.js";
import { addCamera, closeEngines, makeEngine, DT } from "./helpers/camera-harness.js";
import { addFollower, makeTargets } from "./helpers/follow-target.js";
import { readerOf, recordFollowLost, sample2D, sample3D, statuses } from "./helpers/follow-lost.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await closeEngines();
});

const DEAD = "CAMERA:FOLLOW_TARGET_DEAD";

/** Run `body` once in a chunk loop over the cameras of `engine`, which must hold one. */
function inLoop<T>(engine: GwenEngine, body: () => T): T {
  let box: { value: T } | undefined;
  for (const _chunk of engine.createQuery([Camera])) {
    box = { value: body() };
    break;
  }
  if (box === undefined) throw new Error("the loop did not run");
  return box.value;
}

/** A camera at the origin, bound to `viewport`: 0 orthographic, 1 perspective, 2 XR. */
function newCamera(engine: GwenEngine, viewport: string, projectionType = 0): EntityId {
  engine.inject("viewportManager").set(viewport, { x: 0, y: 0, width: 1, height: 1 });
  const id = engine.createEntity();
  const at = { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 };
  const lens = { projectionType, zoom: 1, fov: 1, near: 0.1, far: 1000 };
  engine.addComponent(id, Camera, { active: 1, priority: 0, ...at, ...lens });
  setCameraViewport(engine, id, viewport);
  return id;
}

/** `"accepted"`, or the code of what `setCameraFollow` throws. */
function follow(engine: GwenEngine, camera: EntityId, target: EntityId): string {
  try {
    setCameraFollow(engine, camera, target, { lerp: 1 });
  } catch (error) {
    if (error instanceof GwenError) return error.code;
    throw error;
  }
  return "accepted";
}

function xOf(engine: GwenEngine, viewport: string): number | undefined {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position.x;
}

/** An engine with one camera on `main`, so a loop runs, and unprimed 2D and 3D targets. */
async function setup() {
  const engine = await makeEngine();
  addCamera(engine);
  const flat = await makeTargets(engine);
  const deep = await makeTargets(engine, "3d");
  await engine.advance(DT);
  return { engine, flat, deep };
}

/** One camera of each projection. */
function threeCameras(engine: GwenEngine) {
  return {
    ortho: newCamera(engine, "ortho"),
    persp: newCamera(engine, "persp", 1),
    xr: newCamera(engine, "xr", 2),
  };
}

describe("a follow target made or destroyed in an open chunk loop", () => {
  it("a target made in a loop reads Pending there and Ok after it", async () => {
    const { engine, flat, deep } = await setup();
    const reader = readerOf(engine);
    const out = { flat: sample2D(), deep: sample3D() };
    const read = (a: EntityId, b: EntityId): number[] => {
      const [two, three] = [unpackEntityId(a), unpackEntityId(b)];
      return [
        reader.read2D(two.index, two.generation, out.flat),
        reader.read3D(three.index, three.generation, out.deep),
      ];
    };
    const made = inLoop(engine, () => {
      const a = flat.spawn(40, 0, 0, false);
      const b = deep.spawn(50, 0, 0, false);
      return { a, b, there: [...read(a, b), ...read(a, b)] };
    });
    const { Pending, Ok } = statuses();
    expect(made.there).toEqual([Pending, Pending, Pending, Pending]);
    expect(out).toEqual({ flat: sample2D(), deep: sample3D() });

    await engine.advance(DT);

    expect(read(made.a, made.b)).toEqual([Ok, Ok]);
    expect([out.flat.x, out.deep.x]).toEqual([40, 50]);
  });

  it("an index read for an older entity reads Pending for the one made in a loop", async () => {
    const { engine, flat, deep } = await setup();
    const reader = readerOf(engine);
    const cases = [
      { targets: flat, read: (i: number, g: number) => reader.read2D(i, g, sample2D()) },
      { targets: deep, read: (i: number, g: number) => reader.read3D(i, g, sample3D()) },
    ];
    for (const { targets, read } of cases) {
      const first = targets.spawn(7, 0, 0, false);
      const old = unpackEntityId(first);
      read(old.index, old.generation);
      targets.despawn(first);
      const made = inLoop(engine, () => {
        const id = unpackEntityId(targets.spawn(40, 0, 0, false));
        return { id, there: read(id.index, id.generation) };
      });
      expect(made.id.index).toBe(old.index);
      expect(made.there).toBe(statuses().Pending);

      await engine.advance(DT);

      expect(read(made.id.index, made.id.generation)).toBe(statuses().Ok);
      expect(read(old.index, old.generation)).toBe(statuses().Gone);
    }
  });

  it("a follow asked in the loop and again after it reaches its target", async () => {
    const { engine, flat, deep } = await setup();
    const { ortho, persp, xr } = threeCameras(engine);
    const ask = (a: EntityId, b: EntityId): string[] => [
      follow(engine, ortho, a),
      follow(engine, persp, b),
      follow(engine, xr, a),
    ];
    const made = inLoop(engine, () => {
      const a = flat.spawn(40, 0, 0, false);
      const b = deep.spawn(50, 0, 0, false);
      return { a, b, codes: ask(a, b) };
    });
    const accepted = ["accepted", "accepted", "accepted"];
    expect(made.codes).toEqual(accepted);
    expect(ask(made.a, made.b)).toEqual(accepted);

    await engine.advance(DT);

    expect([xOf(engine, "ortho"), xOf(engine, "persp")]).toEqual([40, 50]);
    expect(getCameraFollow(engine, xr)?.targetId).toBe(made.a);
  });

  it("a follow asked only in the loop starts on the first frame after it", async () => {
    const { engine, flat, deep } = await setup();
    const { ortho, persp, xr } = threeCameras(engine);
    const reused = newCamera(engine, "reused");
    const events = recordFollowLost(engine);
    const logged = vi.spyOn(engine.logger, "error");
    const old = flat.spawn(7, 0, 0, false);
    const { index, generation } = unpackEntityId(old);
    readerOf(engine).read2D(index, generation, sample2D()); // the index is read for `old`
    flat.despawn(old);
    const made = inLoop(engine, () => {
      const heir = flat.spawn(60, 0, 0, false); // takes the slot of `old`
      const a = flat.spawn(40, 0, 0, false);
      const b = deep.spawn(50, 0, 0, false);
      const codes = [
        follow(engine, ortho, a),
        follow(engine, persp, b),
        follow(engine, xr, a),
        follow(engine, reused, heir),
      ];
      return { a, heir, codes };
    });
    expect(unpackEntityId(made.heir).index).toBe(index);
    expect(made.codes).toEqual(["accepted", "accepted", "accepted", "accepted"]);

    await engine.advance(DT);

    const xs = ["ortho", "persp", "reused"].map((viewport) => xOf(engine, viewport));
    expect(xs).toEqual([40, 50, 60]);
    expect(getCameraFollow(engine, xr)?.targetId).toBe(made.a);
    expect(engine.getComponent(xr, Camera)?.x).toBe(0);
    expect(events).toEqual([]);
    expect(logged).not.toHaveBeenCalled();

    const asked = [engine.inject("transform:2d"), engine.inject("transform:3d")].map((reader) =>
      vi.spyOn(reader, "has"),
    );
    await engine.advance(DT);
    await engine.advance(DT);
    for (const has of asked) expect(has).not.toHaveBeenCalled(); // no cost for a later frame
  });

  it("a target that waits while CameraSystem reads it fires no follow-lost and no log", async () => {
    const { engine, flat } = await setup();
    engine.inject("viewportManager").set("ortho", { x: 0, y: 0, width: 1, height: 1 });
    const follower = addFollower(engine, "ortho", { x: 7 });
    const events = recordFollowLost(engine);
    const logged = vi.spyOn(engine.logger, "error");
    let code = "not run";
    // An adjuster runs in the chunk loop of `CameraSystem`, before the follower is read.
    addCameraAdjuster(engine, "spawner", (camera) => {
      if (camera.viewportId !== "main" || code !== "not run") return;
      code = follow(engine, follower, flat.spawn(50, 0, 0, false));
    });

    const xs: (number | undefined)[] = [];
    for (let frame = 0; frame < 3; frame += 1) {
      await engine.advance(DT);
      xs.push(xOf(engine, "ortho"));
    }

    expect(code).toBe("accepted");
    expect(xs).toEqual([7, 50, 50]);
    expect(events).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("a target made in a loop with no transform is lost once after it", async () => {
    const { engine } = await setup();
    const { ortho, persp, xr } = threeCameras(engine);
    const events = recordFollowLost(engine);
    const logged = vi.spyOn(engine.logger, "error");
    const made = inLoop(engine, () => {
      const bare = engine.createEntity();
      const codes = [ortho, persp, xr].map((camera) => follow(engine, camera, bare));
      return { bare, codes };
    });
    expect(made.codes).toEqual(["accepted", "accepted", "accepted"]);
    expect(events).toEqual([]);

    for (let frame = 0; frame < 4; frame += 1) await engine.advance(DT);

    const lost = { targetId: made.bare, reason: "no-transform" };
    expect(events).toHaveLength(2); // an XR camera reads no transform
    expect(events).toEqual(
      expect.arrayContaining([
        { cameraId: ortho, ...lost },
        { cameraId: persp, ...lost },
      ]),
    );
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it("a target destroyed before or in a loop is refused by every camera of two engines", async () => {
    const scenes = [await setup(), await setup()];
    for (const { engine, flat } of scenes) {
      const cameras = threeCameras(engine);
      const path = {
        waypoints: [{ position: { x: 1, y: 2, z: 0 }, duration: 1 }],
        opts: {},
        elapsed: 0,
      };
      setCameraPath(engine, cameras.ortho, path);
      engine.addComponent(cameras.ortho, CameraPath, { index: 0, progress: 0 });
      const reused = flat.spawn(1, 0, 0, false);
      const before = flat.spawn(2, 0, 0, false);
      flat.despawn(reused);
      const heir = flat.spawn(3, 0, 0, false);
      expect(unpackEntityId(heir).index).toBe(unpackEntityId(reused).index);
      flat.despawn(before);
      const doomed = flat.spawn(4, 0, 0, false);

      const codes = inLoop(engine, () => {
        flat.despawn(doomed);
        const brief = flat.spawn(5, 0, 0, false);
        flat.despawn(brief);
        return Object.values(cameras).flatMap((camera) =>
          [reused, before, doomed, brief].map((target) => follow(engine, camera, target)),
        );
      });

      expect(codes).toEqual(Array.from({ length: 12 }, () => DEAD));
      for (const camera of Object.values(cameras)) {
        expect(engine.hasComponent(camera, FollowTarget)).toBe(false);
      }
      expect(engine.hasComponent(cameras.ortho, CameraPath)).toBe(true);
      expect(getCameraPath(engine, cameras.ortho)).toBe(path);
    }
  });

  it("a target made, followed then destroyed in one loop is lost once as destroyed", async () => {
    const { engine, flat, deep } = await setup();
    const { ortho, persp, xr } = threeCameras(engine);
    const events = recordFollowLost(engine);
    const made = inLoop(engine, () => {
      const a = flat.spawn(40, 0, 0, false);
      const b = deep.spawn(50, 0, 0, false);
      const early = [follow(engine, ortho, a), follow(engine, persp, b), follow(engine, xr, a)];
      flat.despawn(a);
      deep.despawn(b);
      const late = [follow(engine, ortho, a), follow(engine, persp, b), follow(engine, xr, a)];
      return { a, b, early, late };
    });
    expect(made.early).toEqual(["accepted", "accepted", "accepted"]);
    expect(made.late).toEqual([DEAD, DEAD, DEAD]);

    for (let frame = 0; frame < 4; frame += 1) await engine.advance(DT);

    expect(events).toHaveLength(2); // an XR camera reads no transform
    expect(events).toEqual(
      expect.arrayContaining([
        { cameraId: ortho, targetId: made.a, reason: "destroyed" },
        { cameraId: persp, targetId: made.b, reason: "destroyed" },
      ]),
    );
  });

  it("a held reader reads Pending in a loop, and asks nothing new once the engine stops", async () => {
    // Disposal is last in, first out. The probe reads once the component registry is gone: after
    // the reader is disposed when it is added first, before that when the reader is added first.
    for (const addedFirst of ["probe", "reader"]) {
      const engine = await createEngine({ maxEntities: 10 });
      try {
        let readWhileStopping = (): void => {};
        const dispose = (): void => readWhileStopping();
        const probe = { disposed: false, dispose, [Symbol.dispose]: dispose };
        if (addedFirst === "probe") engine.disposables.add("probe", probe);
        const { index, generation } = unpackEntityId(engine.createEntity());
        const reader = readerOf(engine);
        if (addedFirst === "reader") engine.disposables.add("probe", probe);
        reader.read2D(index, generation, sample2D());
        addCamera(engine); // the first component: its registry is added after the probe
        const there = inLoop(engine, () => {
          const made = unpackEntityId(engine.createEntity());
          return reader.read2D(made.index, made.generation, sample2D());
        });
        expect(there).toBe(statuses().Pending);
        const read = (asked: number): number | string => {
          try {
            return reader.read2D(index, asked, sample2D());
          } catch (error) {
            if (error instanceof GwenError) return error.code;
            throw error;
          }
        };
        const seen: (number | string)[] = [];
        readWhileStopping = () => {
          seen.push(read(generation), read(generation + 1));
        };

        await engine.stop();

        const { NoTransform, Gone } = statuses();
        expect({ addedFirst, seen }).toEqual({ addedFirst, seen: [NoTransform, Gone] });
      } finally {
        await engine.stop();
      }
    }
  });
});
