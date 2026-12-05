// packages/camera-core/tests/camera-follow-dormant.test.ts
/**
 * @file A follow target that its pool released: the camera holds its last position, says so once
 * through `camera:follow-lost` with reason `"dormant"`, and follows the slot again once acquired.
 * `setCameraFollow` refuses such a target with `CAMERA:FOLLOW_TARGET_DORMANT`, or with
 * `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` when it has no transform of the kind the camera reads.
 *
 * Real engine, real `CameraSystem`, real pool, real `advance`. A release is flushed at the end of
 * its frame, after the camera pass: the frame after it is the first that sees the dormant slot.
 * The status is compared to the literal `4` (`CameraTargetStatus.Dormant`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type GwenEngine } from "@gwenjs/core";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { CameraSystem } from "../src/camera-system.js";
import { addFollower } from "./helpers/follow-target.js";
import { addCamera, codeOf, followOf, setFollowError } from "./helpers/follow-verbs.js";
import { readerOf, recordFollowLost, sample2D, sample3D } from "./helpers/follow-lost.js";
import { makePooledTargets } from "./helpers/pooled-target.js";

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

describe("camera:follow-lost — a released pooled target", () => {
  it("camera:follow-lost fires once with reason dormant when the pooled target is released, and the camera keeps its last position", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 2);
    const events = recordFollowLost(engine);
    const target = targets.acquire(100);
    const cam = addFollower(engine, "main", { target });
    await advance(engine, 3);
    expect(pushedX(engine, "main")).toBeCloseTo(100);

    targets.pool.release(target);
    await advance(engine, 1);
    expect(events).toEqual([]); // the release is flushed after the camera pass of its frame
    targets.move(target, 500);
    await advance(engine, 3);

    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "dormant" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(100);
  });

  it("a camera follows its pooled target again on the first frame after the slot is acquired again, and reports the next release again", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 2);
    const events = recordFollowLost(engine);
    const target = targets.acquire(100);
    const cam = addFollower(engine, "main", { target });
    await advance(engine, 3);
    targets.pool.release(target);
    await advance(engine, 3);
    expect(events).toHaveLength(1);

    const again = targets.acquire(300);
    expect(again).toBe(target);
    await advance(engine, 1);
    expect(pushedX(engine, "main")).toBeCloseTo(300);
    expect(events).toHaveLength(1);

    targets.pool.release(again);
    await advance(engine, 3);
    const lost = { cameraId: cam, targetId: target, reason: "dormant" };
    expect(events).toEqual([lost, lost]);
  });

  it("a follower of an acquired pooled target moves toward its pose while a follower of a released one holds its position", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 2);
    const asleep = targets.acquire(100);
    const awake = targets.acquire(200);
    addFollower(engine, "main", { target: asleep, x: 5 });
    addFollower(engine, "minimap", { target: awake, x: 5 });
    await advance(engine, 3);
    targets.pool.release(asleep);
    await advance(engine, 1); // the camera still follows in the frame of the release

    targets.move(asleep, 150);
    targets.move(awake, 250);
    await advance(engine, 3);

    expect(pushedX(engine, "main")).toBeCloseTo(100);
    expect(pushedX(engine, "minimap")).toBeCloseTo(250);
  });

  it("a dormant target writes no error log and nothing on engine.errors", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const events = recordFollowLost(engine);
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    const logged = vi.spyOn(engine.logger, "error");
    const target = targets.acquire(100);
    addFollower(engine, "main", { target });
    await advance(engine, 2);
    targets.pool.release(target);

    await advance(engine, 3);

    expect(events.map((event) => event.reason)).toEqual(["dormant"]); // the loss is reported by the hook only
    expect(logged).not.toHaveBeenCalled();
    // The dev-only staging warning of the `addComponent` calls above is not what this test looks for.
    expect(codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED")).toEqual([]);
  });

  it("two engines report a dormant target for their own camera only", async () => {
    const first = await makeEngine();
    const second = await makeEngine();
    const firstTargets = await makePooledTargets(first, 1);
    const secondTargets = await makePooledTargets(second, 1);
    const firstEvents = recordFollowLost(first);
    const secondEvents = recordFollowLost(second);
    const firstTarget = firstTargets.acquire(100);
    const secondTarget = secondTargets.acquire(100);
    expect(secondTarget).toBe(firstTarget);
    const firstCam = addFollower(first, "main", { target: firstTarget });
    addFollower(second, "main", { target: secondTarget });
    await advanceBoth(first, second, 2);

    firstTargets.pool.release(firstTarget);
    await advanceBoth(first, second, 1);
    firstTargets.move(firstTarget, 500);
    secondTargets.move(secondTarget, 300);
    await advanceBoth(first, second, 3);

    expect(firstEvents).toEqual([{ cameraId: firstCam, targetId: firstTarget, reason: "dormant" }]);
    expect(secondEvents).toEqual([]);
    expect(pushedX(first, "main")).toBeCloseTo(100);
    expect(pushedX(second, "main")).toBeCloseTo(300);
  });

  it("a hand-added follow of an already released pooled target fires camera:follow-lost with reason dormant on its first frame", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const events = recordFollowLost(engine);
    const target = targets.acquire(100);
    targets.pool.release(target);
    await advance(engine, 1); // the slot is dormant from the end of this frame

    const cam = addFollower(engine, "main", { target, x: 5 });
    await advance(engine, 1);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "dormant" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(5);

    expect(targets.acquire(300)).toBe(target);
    await advance(engine, 1);
    expect(pushedX(engine, "main")).toBeCloseTo(300);
  });

  it("a perspective camera that follows a released pooled 3D target fires camera:follow-lost with reason dormant", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "3d");
    const events = recordFollowLost(engine);
    const target = targets.acquire(100, 0, 40);
    const cam = addFollower(engine, "main", { target, projectionType: 1 });
    await advance(engine, 3);
    expect(pushedX(engine, "main")).toBeCloseTo(100);

    targets.pool.release(target);
    await advance(engine, 1);
    targets.move(target, 500, 0, 40);
    await advance(engine, 3);

    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "dormant" }]);
    expect(pushedX(engine, "main")).toBeCloseTo(100);
  });

  it("a pooled target that is released and then destroyed is reported once, as dormant", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const events = recordFollowLost(engine);
    const target = targets.acquire(100);
    const cam = addFollower(engine, "main", { target });
    await advance(engine, 3);
    targets.pool.release(target);
    await advance(engine, 3);

    targets.pool.destroyAll();
    await advance(engine, 3);

    expect(engine.isAlive(target)).toBe(false);
    expect(events).toEqual([{ cameraId: cam, targetId: target, reason: "dormant" }]);
  });

  it("a pool of one slot: the only target is lost when released, and the camera follows its new life after acquire", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const events = recordFollowLost(engine);
    const target = targets.acquire(100);
    addFollower(engine, "main", { target });
    await advance(engine, 3);
    targets.pool.release(target);
    await advance(engine, 1);
    targets.move(target, 250);
    await advance(engine, 3);
    expect(events).toHaveLength(1);
    expect(pushedX(engine, "main")).toBeCloseTo(100);

    expect(targets.acquire(400)).toBe(target);
    await advance(engine, 3);

    expect(pushedX(engine, "main")).toBeCloseTo(400);
    expect(events).toHaveLength(1);
  });
});

describe("getCameraTargetReader — a released pooled target", () => {
  it("the target reader reports Dormant (4) for a released pooled target and Ok (0) once the slot is acquired again", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const target = targets.acquire(100);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    await advance(engine, 2);
    expect(reader.read2D(index, generation, sample2D())).toBe(0);

    targets.pool.release(target);
    await advance(engine, 1);
    const out = sample2D();
    expect(reader.read2D(index, generation, out)).toBe(4);
    expect(out).toEqual(sample2D()); // `out` is written only for `Ok`

    targets.acquire(300);
    await advance(engine, 1);
    const pose = sample2D();
    expect(reader.read2D(index, generation, pose)).toBe(0);
    expect(pose.x).toBeCloseTo(300);
  });

  it("the target reader reports Dormant through read3D for a released pooled 3D target", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "3d");
    const target = targets.acquire(100, 0, 40);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    await advance(engine, 2);
    expect(reader.read3D(index, generation, sample3D())).toBe(0);

    targets.pool.release(target);
    await advance(engine, 1);
    const out = sample3D();
    expect(reader.read3D(index, generation, out)).toBe(4);
    expect(out).toEqual(sample3D());
  });

  it("the target reader reports Dormant and not NoTransform when read3D reads a released pooled 2D target", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "2d");
    const target = targets.acquire(100);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    await advance(engine, 2);
    targets.pool.release(target);
    await advance(engine, 1);

    expect(reader.read3D(index, generation, sample3D())).toBe(4);
  });

  it("the target reader reports Dormant and not NoTransform when read2D reads a released pooled 3D target", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "3d");
    const target = targets.acquire(100, 0, 40);
    const { index, generation } = unpackEntityId(target);
    const reader = readerOf(engine);
    await advance(engine, 2);
    targets.pool.release(target);
    await advance(engine, 1);

    expect(reader.read2D(index, generation, sample2D())).toBe(4);
  });
});

describe("setCameraFollow — a released pooled target", () => {
  it("setCameraFollow throws CAMERA:FOLLOW_TARGET_DORMANT for a released pooled target, writes nothing, and accepts it once the slot is acquired again", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const target = targets.acquire(100);
    targets.pool.release(target);
    await advance(engine, 1); // the slot is dormant from the end of this frame
    const cam = addCamera(engine);

    expect(codeOf(setFollowError(engine, cam, target, { lerp: 1 }))).toBe(
      "CAMERA:FOLLOW_TARGET_DORMANT",
    );
    expect(followOf(engine, cam)).toBeUndefined();

    const xr = addCamera(engine, { projectionType: 2, viewport: "minimap" }); // reads no transform
    expect(setFollowError(engine, xr, target)).toBeUndefined();
    expect(followOf(engine, xr)?.targetId).toBe(target);

    expect(targets.acquire(300)).toBe(target);
    expect(setFollowError(engine, cam, target, { lerp: 1 })).toBeUndefined();
    expect(followOf(engine, cam)?.targetId).toBe(target);
  });

  it("setCameraFollow keeps throwing CAMERA:FOLLOW_TARGET_NO_TRANSFORM for a released pooled target that has no transform of the wanted kind", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "none");
    const target = targets.acquire(0);
    const cam = addCamera(engine);
    expect(codeOf(setFollowError(engine, cam, target))).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    targets.pool.release(target);
    await advance(engine, 1);

    expect(codeOf(setFollowError(engine, cam, target))).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    expect(followOf(engine, cam)).toBeUndefined();
  });

  it("a perspective camera gets CAMERA:FOLLOW_TARGET_NO_TRANSFORM for a released pooled target that has only a 2D transform", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "2d");
    const target = targets.acquire(100);
    targets.pool.release(target);
    await advance(engine, 1);
    const cam = addCamera(engine, { projectionType: 1 });

    expect(codeOf(setFollowError(engine, cam, target))).toBe("CAMERA:FOLLOW_TARGET_NO_TRANSFORM");
    expect(followOf(engine, cam)).toBeUndefined();
  });

  it("a follow requested in the frame of the release is accepted, and the same request after the flush throws and keeps that follow", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1);
    const target = targets.acquire(100);
    await advance(engine, 2);
    const cam = addCamera(engine);

    targets.pool.release(target);
    expect(setFollowError(engine, cam, target, { lerp: 1 })).toBeUndefined(); // release is deferred
    await advance(engine, 1);

    expect(codeOf(setFollowError(engine, cam, target, { lerp: 0.5 }))).toBe(
      "CAMERA:FOLLOW_TARGET_DORMANT",
    );
    expect(followOf(engine, cam)).toMatchObject({ targetId: target, lerp: 1 });
  });

  it("a perspective camera cannot follow a released pooled 3D target", async () => {
    const engine = await makeEngine();
    const targets = await makePooledTargets(engine, 1, "3d");
    const target = targets.acquire(100, 0, 40);
    targets.pool.release(target);
    await advance(engine, 1);
    const cam = addCamera(engine, { projectionType: 1 });

    expect(codeOf(setFollowError(engine, cam, target))).toBe("CAMERA:FOLLOW_TARGET_DORMANT");
    expect(followOf(engine, cam)).toBeUndefined();
  });

  it("two engines refuse a released target for their own pool only", async () => {
    const first = await makeEngine();
    const second = await makeEngine();
    const firstTargets = await makePooledTargets(first, 1);
    const secondTargets = await makePooledTargets(second, 1);
    const firstTarget = firstTargets.acquire(100);
    const secondTarget = secondTargets.acquire(100);
    expect(secondTarget).toBe(firstTarget);
    firstTargets.pool.release(firstTarget);
    await advanceBoth(first, second, 1);
    const firstCam = addCamera(first);
    const secondCam = addCamera(second);

    expect(codeOf(setFollowError(first, firstCam, firstTarget))).toBe(
      "CAMERA:FOLLOW_TARGET_DORMANT",
    );
    expect(setFollowError(second, secondCam, secondTarget)).toBeUndefined();
    expect(followOf(first, firstCam)).toBeUndefined();
    expect(followOf(second, secondCam)?.targetId).toBe(secondTarget);
  });
});
