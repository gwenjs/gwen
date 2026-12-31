/**
 * @file The five camera verbs in an open chunk loop, where core holds back adds, removals and
 * destroys (#2338). Real engine, real `CameraSystem`, real `advance`.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { defineActor, definePrefab, useEntityId, useTransform } from "#gwen/actor";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Camera, CameraPath, CameraShake, FollowTarget } from "../src/components.js";
import {
  addCameraShake,
  clearCameraFollow,
  clearCameraShake,
  getCameraClock,
  getCameraFollow,
  getCameraPath,
  getRealClockCameras,
  setCameraClock,
  setCameraFollow,
  setCameraPath,
  setCameraViewport,
} from "../src/index.js";
import { addCamera, closeEngines, makeEngine, positionOf, DT } from "./helpers/camera-harness.js";
import { makeTargets } from "./helpers/follow-target.js";

afterEach(closeEngines);

const NOT_A_CAMERA = "CAMERA:NOT_A_CAMERA";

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

/** An orthographic camera at the origin, bound to `viewport`. */
function newCamera(engine: GwenEngine, viewport: string, priority = 0): EntityId {
  const id = engine.createEntity();
  const at = { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 };
  const lens = { projectionType: 0, zoom: 1, fov: 0, near: 0.1, far: 1000 };
  engine.addComponent(id, Camera, { active: 1, priority, ...at, ...lens });
  setCameraViewport(engine, id, viewport);
  return id;
}

/** The code of what `run` throws, or `"accepted"`. */
function codeOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenError) return error.code;
    throw error;
  }
  return "accepted";
}

/** What each of the five verbs answers for `cameraId`. */
function fiveVerbs(engine: GwenEngine, cameraId: EntityId, targetId: EntityId): string[] {
  return [
    codeOf(() => setCameraFollow(engine, cameraId, targetId)),
    codeOf(() => clearCameraFollow(engine, cameraId)),
    codeOf(() => addCameraShake(engine, cameraId, 0.5)),
    codeOf(() => clearCameraShake(engine, cameraId)),
    codeOf(() => setCameraClock(engine, cameraId, "real")),
  ];
}

const REFUSED = Array.from({ length: 5 }, () => NOT_A_CAMERA);

/** An engine with one camera on `main`, so a loop runs, and a target at x = 50. */
async function setup() {
  const engine = await makeEngine();
  const viewports = engine.inject("viewportManager");
  for (const id of ["follow", "shake"]) viewports.set(id, { x: 0, y: 0, width: 1, height: 1 });
  const first = addCamera(engine);
  const targets = await makeTargets(engine);
  const target = targets.spawn(50);
  await engine.advance(DT);
  return { engine, first, targets, target };
}

describe("camera verbs in an open chunk loop", () => {
  it("five verbs on a new camera", async () => {
    const { engine, target } = await setup();
    const made = inLoop(engine, () => {
      const follow = newCamera(engine, "follow");
      const shake = newCamera(engine, "shake");
      const stopped = newCamera(engine, "main", -1);
      const calm = newCamera(engine, "main", -1);
      const timed = newCamera(engine, "main", -1);
      const codes = [
        codeOf(() => setCameraFollow(engine, follow, target, { lerp: 1 })),
        codeOf(() => {
          setCameraFollow(engine, stopped, target);
          clearCameraFollow(engine, stopped);
        }),
        codeOf(() => addCameraShake(engine, shake, 1, { decay: 0.0001, maxOffset: 30 })),
        codeOf(() => {
          addCameraShake(engine, calm, 1);
          clearCameraShake(engine, calm);
        }),
        codeOf(() => setCameraClock(engine, timed, "real")),
      ];
      return { codes, follow, shake, stopped, calm, timed };
    });
    expect(made.codes).toEqual(Array.from({ length: 5 }, () => "accepted"));

    let followX: number | undefined;
    let shaken = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      await engine.advance(DT);
      const cameras = engine.inject("cameraManager");
      followX = cameras.get("follow")?.worldTransform.position.x;
      shaken = Math.max(shaken, Math.abs(cameras.get("shake")?.worldTransform.position.x ?? 0));
    }
    expect(followX).toBe(50);
    expect(shaken).toBeGreaterThan(1);
    expect(getCameraFollow(engine, made.stopped)).toBeUndefined();
    expect(engine.getComponent(made.calm, CameraShake)?.trauma).toBe(0);
    expect(getCameraClock(engine, made.timed)).toBe("real");
  });

  it("destroyed target", async () => {
    const { engine, targets, target } = await setup();
    targets.despawn(target);
    const made = inLoop(engine, () => {
      const camera = newCamera(engine, "follow");
      return { camera, code: codeOf(() => setCameraFollow(engine, camera, target)) };
    });
    expect(made.code).toBe("CAMERA:FOLLOW_TARGET_DEAD");
    expect(engine.hasComponent(made.camera, FollowTarget)).toBe(false);
  });

  it("removed camera", async () => {
    const { engine, target } = await setup();
    const camera = addCamera(engine);
    const codes = inLoop(engine, () => {
      engine.removeComponent(camera, Camera);
      return fiveVerbs(engine, camera, target);
    });
    expect(codes).toEqual(REFUSED);
    expect(engine.hasComponent(camera, CameraShake)).toBe(false);
    expect(engine.hasComponent(camera, FollowTarget)).toBe(false);
    expect(getRealClockCameras(engine).has(camera)).toBe(false);
  });

  it("destroyed or no Camera", async () => {
    const { engine, target } = await setup();
    const doomed = addCamera(engine);
    const bare = engine.createEntity();
    engine.addComponent(bare, CameraShake, { trauma: 0.25, decay: 1, maxX: 1, maxY: 1 });
    engine.addComponent(bare, CameraPath, { index: 0, progress: 0 });
    const waypoints = [{ position: { x: 1, y: 2, z: 0 }, duration: 1 }];
    const path = { waypoints, opts: {}, elapsed: 0 };
    setCameraPath(engine, bare, path);
    const codes = inLoop(engine, () => {
      engine.destroyEntity(doomed);
      const young = engine.createEntity();
      return [doomed, bare, young].map((id) => fiveVerbs(engine, id, target));
    });
    expect(codes).toEqual([REFUSED, REFUSED, REFUSED]);
    expect(engine.getComponent(bare, CameraShake)?.trauma).toBe(0.25);
    expect(engine.hasComponent(bare, FollowTarget)).toBe(false);
    expect(engine.hasComponent(bare, CameraPath)).toBe(true);
    expect(getCameraPath(engine, bare)).toBe(path);
    expect([...getRealClockCameras(engine)]).toEqual([]);
  });

  it("clear a waiting shake", async () => {
    const { engine } = await setup();
    const camera = addCamera(engine);
    const removed = addCamera(engine, { shake: { trauma: 0.5, decay: 1 } });
    inLoop(engine, () => {
      addCameraShake(engine, camera, 1, { decay: 0.25, maxOffset: { x: 40, y: 12 } });
      clearCameraShake(engine, camera);
      engine.removeComponent(removed, CameraShake);
      clearCameraShake(engine, removed);
    });
    const stored = engine.getComponent(camera, CameraShake);
    expect([stored?.trauma, stored?.decay, stored?.maxX, stored?.maxY]).toEqual([0, 0.25, 40, 12]);
    expect(engine.getComponent(removed, CameraShake)).toBeUndefined();
  });

  it("actor factory camera", async () => {
    const { engine } = await setup();
    let code = "not run";
    const Hero = defineActor("CameraInLoopHero", definePrefab([]), () => {
      const self = useEntityId();
      useTransform().setPosition(120, 0);
      const camera = newCamera(engine, "follow");
      code = codeOf(() => setCameraFollow(engine, camera, self, { lerp: 1 }));
      return {};
    });
    await engine.use(Hero._plugin);
    inLoop(engine, () => {
      Hero._plugin.spawn();
    });
    expect(code).toBe("accepted");
    for (let frame = 0; frame < 4; frame += 1) await engine.advance(DT);
    expect(engine.inject("cameraManager").get("follow")?.worldTransform.position.x).toBe(120);
    expect(positionOf(engine).x).toBe(0);
  });
});
