// packages/camera-core/tests/camera-follow-lost.test.ts
/**
 * @file `camera:follow-lost`: a camera whose target is destroyed, recycled or has no transform
 * says so once, through the hook, and keeps its last position.
 *
 * Real engine, real `CameraSystem`, real `advance`. The follows are added by hand through
 * `addFollower`. The hook is read with `engine.hooks.hook`. Not typechecked:
 * `packages/camera-core/tsconfig.json` includes `src` only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type EntityId, type GwenEngine } from "@gwenjs/core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { Camera, FollowTarget } from "../src/components.js";
import { CameraSystem } from "../src/camera-system.js";
import { addFollower, makeTargets } from "./helpers/follow-target.js";
import { recordFollowLost } from "./helpers/follow-lost.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** A real engine with the camera system and two viewports, stopped in `afterEach`. */
async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100 });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const name of ["main", "minimap"]) {
    engine.inject("viewportManager").set(name, { x: 0, y: 0, width: 1, height: 1 });
  }
  await engine.use(CameraSystem());
  return engine;
}

/** An engine and the 2D targets a camera follows in it. */
async function makeScene() {
  const engine = await makeEngine();
  return { engine, targets: await makeTargets(engine) };
}

async function advance(engine: GwenEngine, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) await engine.advance(0.016);
}

/** Both engines advance one frame at a time, in turn: neither runs ahead of the other. */
async function advanceBoth(first: GwenEngine, second: GwenEngine, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) {
    await first.advance(0.016);
    await second.advance(0.016);
  }
}

function pushedX(engine: GwenEngine, viewport: string): number | undefined {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position.x;
}

describe("camera:follow-lost — a destroyed target", () => {
  it("camera:follow-lost fires once with reason destroyed and the camera keeps its last position", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const logged = vi.spyOn(engine.logger, "error");
    await advance(engine, 2);
    expect(events).toEqual([]); // no follower: no hook
    expect(logged).not.toHaveBeenCalled(); // and no log

    const target = targets.spawn(100);
    const cam = addFollower(engine, "main", { target });
    await advance(engine, 3);
    expect(pushedX(engine, "main")).toBeCloseTo(100);
    expect(events).toEqual([]);

    targets.despawn(target);
    await advance(engine, 4);

    expect(events).toHaveLength(1);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "destroyed" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(100);
  });

  it("camera:follow-lost fires once with reason destroyed for a target whose slot was recycled", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const old = targets.spawn(100);
    targets.despawn(old);
    const reused = targets.spawn(300);
    expect(unpackEntityId(reused).index).toBe(unpackEntityId(old).index);
    const live = addFollower(engine, "main", { target: reused });
    const stale = addFollower(engine, "minimap", { target: old, x: 5 });

    await advance(engine, 4);

    expect(events).toHaveLength(1);
    expect(events).toEqual([{ cameraId: stale, targetId: old, reason: "destroyed" }]);
    expect(events.some((event) => event.cameraId === live)).toBe(false);
    expect(pushedX(engine, "minimap")).toBeCloseTo(5);
    expect(pushedX(engine, "main")).toBeCloseTo(300);
  });

  it("a destroyed target writes no error log and nothing on engine.errors", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    const logged = vi.spyOn(engine.logger, "error");
    const gone = targets.spawn(100);
    addFollower(engine, "main", { target: gone });
    targets.despawn(gone);

    await advance(engine, 3);

    expect(events.map((event) => event.reason)).toEqual(["destroyed"]); // the loss is reported by the hook only
    expect(logged).not.toHaveBeenCalled();
    // The dev-only staging warning of the `addComponent` calls above is not what this test looks for.
    expect(codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED")).toEqual([]);
  });
});

describe("camera:follow-lost — a target with no transform", () => {
  it("camera:follow-lost fires once with reason no-transform and writes no log and nothing on engine.errors", async () => {
    const engine = await makeEngine();
    const events = recordFollowLost(engine);
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    const logged = vi.spyOn(engine.logger, "error");
    const target = engine.createEntity();
    engine.addComponent(target, Camera, { x: 100, y: 100 }); // a Camera is not a transform
    const cam = addFollower(engine, "main", { target, x: 5 });

    await advance(engine, 4);

    expect(events).toHaveLength(1);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(5);
    expect(logged).not.toHaveBeenCalled();
    // The dev-only staging warning of the `addComponent` calls above is not what this test looks for.
    expect(codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED")).toEqual([]);
  });

  it("camera:follow-lost does not fire again when a target with no transform is then destroyed", async () => {
    const engine = await makeEngine();
    const events = recordFollowLost(engine);
    const target = engine.createEntity();
    engine.addComponent(target, Camera, { x: 100, y: 100 }); // a Camera is not a transform
    const cam = addFollower(engine, "main", { target, x: 5 });
    await advance(engine, 3);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);

    engine.destroyEntity(target);
    await advance(engine, 4);

    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(5);
  });
});

describe("camera:follow-lost — once per loss", () => {
  it("camera:follow-lost fires again for the same camera when it loses a second target", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const first = targets.spawn(10);
    const second = targets.spawn(200);
    const cam = addFollower(engine, "main", { target: first });
    await advance(engine, 2);

    targets.despawn(first);
    await advance(engine, 3);
    expect(events.map((event) => event.targetId)).toEqual([first]);

    engine.addComponent(cam, FollowTarget, { entityId: unpackEntityId(second) });
    await advance(engine, 3);
    expect(pushedX(engine, "main")).toBeCloseTo(200);
    expect(events).toHaveLength(1);

    targets.despawn(second);
    await advance(engine, 3);

    expect(events).toEqual([
      { cameraId: cam, targetId: first, reason: "destroyed" },
      { cameraId: cam, targetId: second, reason: "destroyed" },
    ]);

    // A camera with no follow keeps no record: the same dead target, followed again, reports again.
    engine.removeComponent(cam, FollowTarget);
    await advance(engine, 2);
    expect(events).toHaveLength(2);
    engine.addComponent(cam, FollowTarget, { entityId: unpackEntityId(second), lerp: 1 });
    await advance(engine, 2);
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual({ cameraId: cam, targetId: second, reason: "destroyed" });
  });

  it("camera:follow-lost fires again for the same target after it regained its transform", async () => {
    // A target with a 3D transform only. No public call removes or adds a transform on a live
    // entity, so the camera reads it as 2D (no transform), then as 3D (read), then as 2D again.
    const engine = await makeEngine();
    const events = recordFollowLost(engine);
    const targets = await makeTargets(engine, "3d");
    const target = targets.spawn(40);
    const cam = addFollower(engine, "main", { target, source: 1, x: 5 });

    await advance(engine, 3);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);

    engine.addComponent(cam, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      source: 2,
    });
    await advance(engine, 3);
    expect(pushedX(engine, "main")).toBeCloseTo(40); // read again: the record is reset
    expect(events).toHaveLength(1);

    engine.addComponent(cam, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      source: 1,
    });
    await advance(engine, 3);

    expect(events).toHaveLength(2);
    expect(events[1]).toEqual({ cameraId: cam, targetId: target, reason: "no-transform" });
  });

  it("camera:follow-lost does not fire again when a lost target goes through Pending and back to no-transform", async () => {
    // A 3D-only target with no primed history. Read as 2D it has no transform. Read as 3D its first
    // read is Pending, and the camera stays. Read as 2D again it has no transform: the same loss.
    const engine = await makeEngine();
    const events = recordFollowLost(engine);
    const targets = await makeTargets(engine, "3d");
    const target = targets.spawn(40, 0, 0, false);
    const cam = addFollower(engine, "main", { target, source: 1, x: 5 });
    await advance(engine, 3);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);

    engine.addComponent(cam, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      source: 2,
    });
    await engine.advance(0.016);
    expect(pushedX(engine, "main")).toBeCloseTo(5); // Pending, not Ok: the camera did not move

    engine.addComponent(cam, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      source: 1,
    });
    await advance(engine, 3);

    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);
  });

  it("camera:follow-lost fires again when a camera that was inactive comes back with its target still lost", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const target = targets.spawn(100);
    const cam = addFollower(engine, "main", { target });
    await advance(engine, 2);
    targets.despawn(target);
    await advance(engine, 3);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "destroyed" }]);

    engine.addComponent(cam, Camera, { active: 0 });
    await advance(engine, 3);
    expect(events).toHaveLength(1); // an inactive camera reports nothing

    engine.addComponent(cam, Camera, { active: 1 });
    await advance(engine, 3);

    expect(events).toEqual([
      { cameraId: cam, targetId: target, reason: "destroyed" },
      { cameraId: cam, targetId: target, reason: "destroyed" },
    ]);
  });

  it("two cameras that lose the same target fire the hook once each", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const target = targets.spawn(100);
    const main = addFollower(engine, "main", { target });
    const minimap = addFollower(engine, "minimap", { target, offsetX: 2 });
    await advance(engine, 2);

    targets.despawn(target);
    await advance(engine, 3);

    expect(events).toHaveLength(2);
    expect(events.map((event) => event.cameraId).sort()).toEqual([main, minimap].sort());
    expect(events.every((event) => event.targetId === target && event.reason === "destroyed")).toBe(
      true,
    );
  });

  it("a follow with no target fires no camera:follow-lost while another camera losing its target does", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const logged = vi.spyOn(engine.logger, "error");
    const gone = targets.spawn(100);
    addFollower(engine, "main", { x: 5 }); // the empty reference
    const losing = addFollower(engine, "minimap", { target: gone });
    await advance(engine, 2);
    targets.despawn(gone);

    await advance(engine, 3);

    expect(events).toEqual([{ cameraId: losing, targetId: gone, reason: "destroyed" }]);
    expect(logged).not.toHaveBeenCalled();
    expect(pushedX(engine, "main")).toBeCloseTo(5);
  });
});

describe("camera:follow-lost — engines and handlers", () => {
  it("two engines fire camera:follow-lost for their own camera only", async () => {
    const first = await makeScene();
    const second = await makeScene();
    const firstEvents = recordFollowLost(first.engine);
    const secondEvents = recordFollowLost(second.engine);
    const firstTarget = first.targets.spawn(100);
    const secondTarget = second.targets.spawn(100);
    expect(secondTarget).toBe(firstTarget);
    const firstCam = addFollower(first.engine, "main", { target: firstTarget });
    const secondCam = addFollower(second.engine, "main", { target: secondTarget });
    await advanceBoth(first.engine, second.engine, 2);

    first.targets.despawn(firstTarget);
    await advanceBoth(first.engine, second.engine, 3);
    expect(firstEvents).toEqual([
      { cameraId: firstCam, targetId: firstTarget, reason: "destroyed" },
    ]);
    expect(secondEvents).toEqual([]);
    expect(pushedX(second.engine, "main")).toBeCloseTo(100);

    second.targets.despawn(secondTarget);
    await advanceBoth(first.engine, second.engine, 3);
    expect(secondEvents).toEqual([
      { cameraId: secondCam, targetId: secondTarget, reason: "destroyed" },
    ]);
    expect(firstEvents).toHaveLength(1);
  });

  it("a camera:follow-lost handler can destroy the camera and the next frame runs", async () => {
    const { engine, targets } = await makeScene();
    const events = recordFollowLost(engine);
    const target = targets.spawn(100);
    const cam = addFollower(engine, "main", { target });
    const aliveInHandler: boolean[] = [];
    engine.hooks.hook("camera:follow-lost", (payload: { cameraId: EntityId }) => {
      engine.destroyEntity(payload.cameraId);
      aliveInHandler.push(engine.isAlive(payload.cameraId));
    });
    await advance(engine, 2);

    targets.despawn(target);
    await engine.advance(0.016);
    expect(aliveInHandler).toEqual([false]); // the destroy ran at once, outside the camera loop
    expect(engine.isAlive(cam)).toBe(false);

    await expect(engine.advance(0.016)).resolves.toBeUndefined();
    await advance(engine, 2);
    expect(events).toHaveLength(1);
    expect(aliveInHandler).toHaveLength(1);
  });
});

/** A live entity that holds a `Camera` and no transform: a camera is not a transform. */
function cameraOnly(engine: GwenEngine): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { x: 100, y: 100 });
  return id;
}

describe("camera:follow-lost — the frame logs a lost transform", () => {
  it("camera:follow-lost fires once with reason no-transform and the frame logs CAMERA:FOLLOW_TARGET_NO_TRANSFORM once", async () => {
    const engine = await makeEngine();
    const events = recordFollowLost(engine);
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    const logged = vi.spyOn(engine.logger, "error");
    await advance(engine, 2);
    expect(logged).not.toHaveBeenCalled(); // no follower: no log
    const target = cameraOnly(engine);
    const cam = addFollower(engine, "main", { target, x: 5 });

    await advance(engine, 4);

    expect(logged).toHaveBeenCalledTimes(1);
    const [message, fields] = logged.mock.calls[0] ?? [];
    expect(message).toContain(
      `Camera ${String(cam)} cannot follow entity ${String(target)}: it has no 2D transform.`,
    );
    expect(fields).toEqual({ code: "CAMERA:FOLLOW_TARGET_NO_TRANSFORM" });
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "no-transform" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(5);
    // The dev-only staging warning of the `addComponent` calls above is not what this test looks for.
    expect(codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED")).toEqual([]);
  });

  it('a perspective camera that loses the 3D transform of its target logs "it has no 3D transform"', async () => {
    const { engine, targets } = await makeScene();
    const logged = vi.spyOn(engine.logger, "error");
    const target = targets.spawn(100); // a 2D transform only
    const cam = addFollower(engine, "main", { target, projectionType: 1, x: 5 });

    await advance(engine, 4);

    expect(logged).toHaveBeenCalledTimes(1);
    const [message, fields] = logged.mock.calls[0] ?? [];
    expect(message).toContain(
      `Camera ${String(cam)} cannot follow entity ${String(target)}: it has no 3D transform.`,
    );
    expect(fields).toEqual({ code: "CAMERA:FOLLOW_TARGET_NO_TRANSFORM" });
  });

  it("the log of a lost transform is written again when the camera loses a second target", async () => {
    const engine = await makeEngine();
    const logged = vi.spyOn(engine.logger, "error");
    const first = cameraOnly(engine);
    const second = cameraOnly(engine);
    const cam = addFollower(engine, "main", { target: first, x: 5 });
    await advance(engine, 3);
    expect(logged).toHaveBeenCalledTimes(1);

    engine.addComponent(cam, FollowTarget, { entityId: unpackEntityId(second) });
    await advance(engine, 7);

    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls[0]?.[0]).toContain(`entity ${String(first)}: it has no 2D transform.`);
    expect(logged.mock.calls[1]?.[0]).toContain(
      `entity ${String(second)}: it has no 2D transform.`,
    );
  });

  it("a target with no transform that is then destroyed logs once, for the lost transform only", async () => {
    const engine = await makeEngine();
    const logged = vi.spyOn(engine.logger, "error");
    const target = cameraOnly(engine);
    addFollower(engine, "main", { target, x: 5 });
    await advance(engine, 3);

    engine.destroyEntity(target);
    await advance(engine, 4);

    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.[0]).toContain("it has no 2D transform.");
  });

  it("two engines log a lost transform on their own logger only", async () => {
    const first = await makeEngine();
    const second = await makeEngine();
    const firstLogged = vi.spyOn(first.logger, "error");
    const secondLogged = vi.spyOn(second.logger, "error");
    const firstTarget = cameraOnly(first);
    const secondTarget = cameraOnly(second);
    expect(secondTarget).toBe(firstTarget);
    addFollower(first, "main", { target: firstTarget, x: 5 });
    const idle = addFollower(second, "main", { x: 5 }); // the empty reference: nothing to lose yet

    await advanceBoth(first, second, 3);
    expect(firstLogged).toHaveBeenCalledTimes(1);
    expect(secondLogged).toHaveBeenCalledTimes(0);

    second.addComponent(idle, FollowTarget, { entityId: unpackEntityId(secondTarget) });
    await advanceBoth(first, second, 3);

    expect(secondLogged).toHaveBeenCalledTimes(1);
    expect(firstLogged).toHaveBeenCalledTimes(1);
  });
});
