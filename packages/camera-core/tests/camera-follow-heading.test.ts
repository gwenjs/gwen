// packages/camera-core/tests/camera-follow-heading.test.ts
/**
 * @file `offsetSpace: "heading"`: a follow keeps its offset in the heading of the target. The
 * heading of a 3D target is its yaw (pitch and roll never move the camera), the heading of a 2D
 * target is its `rotation`. The transform the follow reads picks the formula, not the projection.
 *
 * Real engine, real `CameraSystem`, real `advance`. Targets are real actors that turn through
 * `useTransform3D().setRotation` and `useTransform().rotateTo` (`tests/helpers/follow-target.ts`).
 * The verbs are called through `tests/helpers/follow-verbs.ts`. The state read is what
 * the renderer reads: `cameraManager.get(viewport).worldTransform`. Every follow here uses
 * `lerp: 1` unless the test is about the lerp, so the camera sits on its goal after a few frames.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { quatFromAxisAngle, quatMultiply } from "@gwenjs/math";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import type { FollowOpts } from "../src/types.js";
import { CameraPath } from "../src/components.js";
import { CameraSystem } from "../src/camera-system.js";
import { getCameraPath, setCameraPath } from "../src/engine-verbs.js";
import { addFollower, makeTargets } from "./helpers/follow-target.js";
import {
  addCamera,
  codeOf,
  followOf,
  messageOf,
  pushed,
  setFollow,
  setFollowUncheckedError,
} from "./helpers/follow-verbs.js";

const MAX_ENTITIES = 100;
const FRAMES = 3; // the pose a target commits is read one step later
const openEngines: GwenEngine[] = [];

afterEach(async () => {
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** A real engine with the camera system and two viewports, stopped in `afterEach`. */
async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: MAX_ENTITIES });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const name of ["main", "minimap"]) {
    engine.inject("viewportManager").set(name, { x: 0, y: 0, width: 1, height: 1 });
  }
  await engine.use(CameraSystem());
  return engine;
}

/** An engine with the 2D and the 3D targets a camera follows in it. */
async function makeScene() {
  const engine = await makeEngine();
  return { engine, flat: await makeTargets(engine, "2d"), deep: await makeTargets(engine, "3d") };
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

const UP = { x: 0, y: 1, z: 0 };
const RIGHT = { x: 1, y: 0, z: 0 };
const BACK = { x: 0, y: 0, z: 1 };

/** A unit quaternion whose forward is +Y, so exact that the horizontal part of it is 0. */
const FACING_UP = { x: 0.5, y: 0.5, z: -0.5, w: 0.5 };

/** A turn about the y axis: the target faces -Z at 0 and turns toward -X as the angle grows. */
function yaw(angle: number) {
  return quatFromAxisAngle(UP, angle);
}

describe("offsetSpace heading — a 3D target", () => {
  it("offsetSpace heading puts the camera at (6, 0, 0) for a 3D target at the origin with yaw PI/2 and offset (0, 0, 6)", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const behind = addCamera(engine, { projectionType: 1, viewport: "main" });
    const onTarget = addCamera(engine, { projectionType: 1, viewport: "minimap", x: 5, z: 5 });

    setFollow(engine, behind, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
    setFollow(engine, onTarget, target, { lerp: 1, offsetSpace: "heading" });
    await advance(engine, FRAMES);

    expect(pushed(engine, "main")?.x).toBeCloseTo(6);
    expect(pushed(engine, "main")?.z).toBeCloseTo(0);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(0); // offset 0: the camera sits on the target
    expect(pushed(engine, "minimap")?.z).toBeCloseTo(0);
  });

  it("a world follow and a heading follow of the same turned target sit at different places", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const world = addCamera(engine, { projectionType: 1, viewport: "main" });
    const heading = addCamera(engine, { projectionType: 1, viewport: "minimap" });

    setFollow(engine, world, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "world" });
    setFollow(engine, heading, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
    await advance(engine, FRAMES);

    expect(pushed(engine, "main")?.x).toBeCloseTo(0);
    expect(pushed(engine, "main")?.z).toBeCloseTo(6);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(6);
    expect(pushed(engine, "minimap")?.z).toBeCloseTo(0);
  });

  it("offsetSpace heading turns the offset by the yaw only: pitch and roll of a 3D target do not move the camera", async () => {
    const { engine, deep } = await makeScene();
    // Roll first, then pitch, then yaw: the yaw is the last turn, so it alone sets the heading.
    const pitchRoll = quatMultiply(quatFromAxisAngle(RIGHT, 0.5), quatFromAxisAngle(BACK, 0.3));
    const target = deep.spawn(0, 0, 0, true, quatMultiply(yaw(Math.PI / 2), pitchRoll));
    const camera = addCamera(engine, { projectionType: 1 });

    setFollow(engine, camera, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(6);
    expect(pushed(engine)?.y).toBeCloseTo(0);
    expect(pushed(engine)?.z).toBeCloseTo(0);
  });

  it("a heading offset of (0, 3, 6) stays behind a target after it turns a quarter turn from facing -Z", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(10, 0, 20);
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, target, {
      lerp: 1,
      offset: { y: 3, z: 6 },
      offsetSpace: "heading",
    });
    await advance(engine, FRAMES);
    expect(pushed(engine)?.z).toBeGreaterThan(20); // facing -Z: behind is +Z

    deep.turn(target, yaw(Math.PI / 2));
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(16); // facing -X: behind is +X
    expect(pushed(engine)?.y).toBeCloseTo(3);
    expect(pushed(engine)?.z).toBeCloseTo(20);
  });

  const YAWS = [
    { case: "yaw PI", angle: Math.PI, x: 0, z: -6 },
    { case: "yaw -PI/2", angle: -Math.PI / 2, x: -6, z: 0 },
    { case: "yaw PI/4", angle: Math.PI / 4, x: 6 * Math.SQRT1_2, z: 6 * Math.SQRT1_2 },
  ] as const;

  it.each(YAWS)(
    "offsetSpace heading puts an offset of (0, 0, 6) at $case",
    async ({ angle, x, z }) => {
      const { engine, deep } = await makeScene();
      const target = deep.spawn(0, 0, 0, true, yaw(angle));
      const camera = addCamera(engine, { projectionType: 1 });

      setFollow(engine, camera, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
      await advance(engine, FRAMES);

      expect(pushed(engine)?.x).toBeCloseTo(x);
      expect(pushed(engine)?.z).toBeCloseTo(z);
    },
  );

  const SIDEWAYS = [
    { case: "yaw PI/2 gives (6, 0, -2)", angle: Math.PI / 2, x: 6, z: -2 },
    { case: "yaw PI gives (-2, 0, -6)", angle: Math.PI, x: -2, z: -6 },
    {
      case: "yaw PI/4 gives (5.657, 0, 2.828)",
      angle: Math.PI / 4,
      x: 8 * Math.SQRT1_2,
      z: 4 * Math.SQRT1_2,
    },
  ] as const;

  it.each(SIDEWAYS)(
    "offsetSpace heading turns a sideways offset of (2, 0, 6): $case",
    async ({ angle, x, z }) => {
      const { engine, deep } = await makeScene();
      const target = deep.spawn(0, 0, 0, true, yaw(angle));
      const camera = addCamera(engine, { projectionType: 1 });

      setFollow(engine, camera, target, {
        lerp: 1,
        offset: { x: 2, z: 6 },
        offsetSpace: "heading",
      });
      await advance(engine, FRAMES);

      expect(pushed(engine)?.x).toBeCloseTo(x);
      expect(pushed(engine)?.z).toBeCloseTo(z);
    },
  );

  it("a 3D target that turns from yaw PI/2 to straight up leaves the camera at a finite position", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
    await advance(engine, FRAMES);
    expect(pushed(engine)?.x).toBeCloseTo(6); // the heading is read before the target looks up

    deep.turn(target, FACING_UP); // no heading: both horizontal parts of the direction are 0
    await advance(engine, FRAMES);

    const position = pushed(engine);
    expect(Number.isFinite(position?.x)).toBe(true);
    expect(Number.isFinite(position?.y)).toBe(true);
    expect(Number.isFinite(position?.z)).toBe(true);
    expect(position?.x).toBeCloseTo(0); // no heading: the offset is not turned
    expect(position?.z).toBeCloseTo(6);
  });
});

describe("offsetSpace heading — which transform picks the formula", () => {
  it("offsetSpace heading rotates a 2D offset (0, 10) to (-10, 0) for a target rotated by PI/2", async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(0, 0, 0, true, Math.PI / 2);
    const camera = addCamera(engine);

    setFollow(engine, camera, target, { lerp: 1, offset: { y: 10 }, offsetSpace: "heading" });
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(-10);
    expect(pushed(engine)?.y).toBeCloseTo(0);
  });

  const SIDEWAYS_2D = [
    { case: "PI/2 gives (0, 10)", angle: Math.PI / 2, offset: { x: 10, y: 0 }, x: 0, y: 10 },
    {
      case: "PI/6 gives (6.160, 9.330)",
      angle: Math.PI / 6,
      offset: { x: 10, y: 5 },
      x: 6.160254,
      y: 9.330127,
    },
  ] as const;

  it.each(SIDEWAYS_2D)(
    "offsetSpace heading turns a 2D offset with an x part: $case",
    async ({ angle, offset, x, y }) => {
      const { engine, flat } = await makeScene();
      const target = flat.spawn(0, 0, 0, true, angle);
      const camera = addCamera(engine);

      setFollow(engine, camera, target, { lerp: 1, offset, offsetSpace: "heading" });
      await advance(engine, FRAMES);

      expect(pushed(engine)?.x).toBeCloseTo(x);
      expect(pushed(engine)?.y).toBeCloseTo(y);
    },
  );

  it('a perspective camera with source "2d" rotates the offset in the xy plane and keeps offset.z', async () => {
    const { engine, flat } = await makeScene();
    const target = flat.spawn(0, 0, 0, true, Math.PI / 2);
    const camera = addCamera(engine, { projectionType: 1, z: 50 });

    setFollow(engine, camera, target, {
      lerp: 1,
      source: "2d",
      offset: { y: 10, z: 5 },
      offsetSpace: "heading",
    });
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(-10);
    expect(pushed(engine)?.y).toBeCloseTo(0);
    expect(pushed(engine)?.z).toBeCloseTo(5);
  });

  it('an orthographic camera with source "3d" rotates the offset about the y axis', async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const camera = addCamera(engine);

    setFollow(engine, camera, target, {
      lerp: 1,
      source: "3d",
      offset: { y: 2, z: 6 },
      offsetSpace: "heading",
    });
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(6);
    expect(pushed(engine)?.y).toBeCloseTo(2);
    expect(pushed(engine)?.z).toBeCloseTo(0);
  });
});

describe("offsetSpace heading — the frame", () => {
  it("a hand-added FollowTarget with offsetSpace 1 follows in heading space and a value of 2 follows in world space", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    addFollower(engine, "main", { target, projectionType: 1, offsetZ: 6, offsetSpace: 1 });
    addFollower(engine, "minimap", { target, projectionType: 1, offsetZ: 6, offsetSpace: 2 });

    await advance(engine, FRAMES);

    expect(pushed(engine, "main")?.x).toBeCloseTo(6);
    expect(pushed(engine, "main")?.z).toBeCloseTo(0);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(0);
    expect(pushed(engine, "minimap")?.z).toBeCloseTo(6);
  });

  it("the camera moves toward the rotated goal: lerp 0.5 covers half of the distance to (6, 0, 0)", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, target, { lerp: 0.5, offset: { z: 6 }, offsetSpace: "heading" });

    await engine.advance(1 / 60);

    expect(pushed(engine)?.x).toBeCloseTo(3);
    expect(pushed(engine)?.z).toBeCloseTo(0);
  });

  it("a heading follow on one engine does not rotate the offset of a follow on a second engine", async () => {
    const first = await makeScene();
    const second = await makeScene();
    const firstTarget = first.deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const secondTarget = second.deep.spawn(0, 0, 0, true, yaw(0));
    expect(secondTarget).toBe(firstTarget);
    const firstCamera = addCamera(first.engine, { projectionType: 1 });
    const secondCamera = addCamera(second.engine, { projectionType: 1 });
    expect(secondCamera).toBe(firstCamera);

    const heading: FollowOpts = { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" };
    setFollow(first.engine, firstCamera, firstTarget, heading);
    setFollow(second.engine, secondCamera, secondTarget, heading);
    await advanceBoth(first.engine, second.engine, FRAMES);

    expect(pushed(first.engine)?.x).toBeCloseTo(6);
    expect(pushed(first.engine)?.z).toBeCloseTo(0);
    expect(pushed(second.engine)?.x).toBeCloseTo(0);
    expect(pushed(second.engine)?.z).toBeCloseTo(6);
  });
});

describe("offsetSpace heading — setCameraFollow and getCameraFollow", () => {
  it("setCameraFollow called again without offsetSpace goes back to world space", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0, true, yaw(Math.PI / 2));
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, target, { lerp: 1, offset: { z: 6 }, offsetSpace: "heading" });
    await advance(engine, FRAMES);
    expect(pushed(engine)?.x).toBeCloseTo(6);

    setFollow(engine, camera, target, { lerp: 1, offset: { z: 6 } });
    await advance(engine, FRAMES);

    expect(pushed(engine)?.x).toBeCloseTo(0);
    expect(pushed(engine)?.z).toBeCloseTo(6);
  });

  it('getCameraFollow returns offsetSpace "heading" after the call and "world" when it is omitted', async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0);
    const heading = addCamera(engine, { projectionType: 1, viewport: "main" });
    const world = addCamera(engine, { projectionType: 1, viewport: "minimap" });

    setFollow(engine, heading, target, { offsetSpace: "heading" });
    setFollow(engine, world, target);

    expect(followOf(engine, heading)?.offsetSpace).toBe("heading");
    expect(followOf(engine, world)?.offsetSpace).toBe("world");
  });

  const BAD = [
    { case: '"local"', value: "local", what: 'Received "local".' },
    { case: '"HEADING"', value: "HEADING", what: 'Received "HEADING".' },
    { case: "1", value: 1, what: "Received 1." },
    { case: "null", value: null, what: "Received null." },
  ] as const;

  it.each(BAD)(
    "setCameraFollow rejects offsetSpace $case with CAMERA:INVALID_FOLLOW_OPTIONS",
    async ({ value, what }) => {
      const { engine, deep } = await makeScene();
      const target = deep.spawn(0, 0, 0);
      const camera = addCamera(engine, { projectionType: 1 });

      const thrown = setFollowUncheckedError(engine, camera, target, { offsetSpace: value });

      expect(codeOf(thrown)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
      expect(messageOf(thrown)).toContain(
        `follow: "offsetSpace" must be "world" or "heading". ${what}`,
      );
      expect(followOf(engine, camera)).toBeUndefined(); // nothing written
    },
  );

  it("setCameraFollow reports a bad offsetSpace before a camera check", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0);
    const notACamera = deep.spawn(5, 0, 0);

    const thrown = setFollowUncheckedError(engine, notACamera, target, { offsetSpace: "local" });

    expect(codeOf(thrown)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
  });

  it("setCameraFollow reports a bad offsetSpace before a dead target and keeps the previous follow", async () => {
    const { engine, deep } = await makeScene();
    const target = deep.spawn(0, 0, 0);
    const gone = deep.spawn(5, 0, 0);
    deep.despawn(gone);
    const camera = addCamera(engine, { projectionType: 1 });
    setFollow(engine, camera, target, { lerp: 0.5, offset: { x: 1, y: 2, z: 3 } });
    const path = {
      waypoints: [{ position: { x: 50, y: 0, z: 0 }, duration: 1 }],
      opts: {},
      elapsed: 0,
    };
    setCameraPath(engine, camera, path);
    engine.addComponent(camera, CameraPath, { index: 0, progress: 0 });

    const thrown = setFollowUncheckedError(engine, camera, gone, { offsetSpace: "local" });

    expect(codeOf(thrown)).toBe("CAMERA:INVALID_FOLLOW_OPTIONS");
    const kept = followOf(engine, camera);
    expect(kept?.targetId).toBe(target);
    expect(kept?.lerp).toBeCloseTo(0.5, 5);
    expect(kept?.offset).toEqual({ x: 1, y: 2, z: 3 });
    expect(getCameraPath(engine, camera)).toBe(path);
    expect(engine.hasComponent(camera, CameraPath)).toBe(true);
  });
});
