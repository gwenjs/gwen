// packages/camera-core/tests/camera-follow-transform.test.ts
import { afterEach, describe, it, expect, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type GwenEngine } from "@gwenjs/core";
import { defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { Camera, FollowTarget } from "../src/components.js";
import { CameraSystem } from "../src/camera-system.js";
import { addFollower, makeTargets, primeReads, type TargetKind } from "./helpers/follow-target.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

const VIEWPORTS = ["main", "minimap", "hud", "map"];

/** A real engine with the camera system and four viewports, stopped in `afterEach`. */
async function makeEngine(options: { physicsHz?: number } = {}): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100, ...options });
  openEngines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const name of VIEWPORTS) {
    engine.inject("viewportManager").set(name, { x: 0, y: 0, width: 1, height: 1 });
  }
  await engine.use(CameraSystem());
  if (options.physicsHz !== undefined) await engine.startExternal(); // arms the fixed step
  return engine;
}

/** An engine and the targets a camera follows in it. */
async function makeScene(kind: TargetKind = "2d") {
  const engine = await makeEngine();
  return { engine, targets: await makeTargets(engine, kind) };
}

/** Where the camera pushed for `viewport` sits after the frame. */
function pushed(engine: GwenEngine, viewport: string) {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position;
}

describe("CameraSystem — follow reads the transform of the target", () => {
  it("a camera follows a target that has a 2D transform and no Camera component", async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(100, 200);
    expect(engine.hasComponent(target, Camera)).toBe(false);
    addFollower(engine, "main", { target, offsetX: 10, offsetY: -5 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(110);
    expect(pushed(engine, "main")?.y).toBeCloseTo(195);
  });

  it("a perspective camera follows a 3D transform by default", async () => {
    const { engine, targets } = await makeScene("3d");
    const target = targets.spawn(10, 20, 30);
    addFollower(engine, "main", { target, projectionType: 1, offsetX: 1, offsetY: 2, offsetZ: 3 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")).toMatchObject({ x: 11, y: 22, z: 33 });
  });

  it('source "2d" makes a perspective camera read the 2D transform', async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(100, 200);
    addFollower(engine, "main", { target, projectionType: 1, source: 1, z: 50, offsetZ: 7 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")).toMatchObject({ x: 100, y: 200, z: 7 });
  });

  it("a target that carries only a Camera is not followed", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    const target = engine.createEntity();
    engine.addComponent(target, Camera, { x: 100, y: 100 });
    addFollower(engine, "main", { target, x: 5 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(5);
    expect(pushed(engine, "main")?.y).toBeCloseTo(0);
    // The dev-only staging warning of the `addComponent` calls above is not what this test looks for.
    expect(codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED")).toEqual([]);
  });

  it("the z of a 2D target is 0 for an orthographic and a perspective camera", async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(1, 2);
    addFollower(engine, "main", { target, z: 50, offsetZ: 3 });
    addFollower(engine, "minimap", { target, projectionType: 1, source: 1, z: 50, offsetZ: 3 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")?.z).toBeCloseTo(3);
    expect(pushed(engine, "minimap")?.z).toBeCloseTo(3);
  });
});

describe("CameraSystem — follow lerp is time-based", () => {
  it("lerp covers the same distance in one step of 1/30 s as in two steps of 1/60 s", async () => {
    const coarse = await makeEngine();
    const fine = await makeEngine();
    for (const engine of [coarse, fine]) {
      const targets = await makeTargets(engine);
      addFollower(engine, "main", { target: targets.spawn(100), lerp: 0.5 });
    }

    await coarse.advance(1 / 30);
    await fine.advance(1 / 60);
    await fine.advance(1 / 60);

    // 1 - (1 - 0.5) ** 2 = 0.75 of 100 on both.
    expect(pushed(coarse, "main")?.x).toBeCloseTo(75, 3);
    expect(pushed(fine, "main")?.x).toBeCloseTo(75, 3);
  });

  it("lerp 0 never moves the camera, lerp 1 reaches the target in one frame, dt 0 leaves it still, lerp above 1 acts as 1", async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(100);
    const lerps = [0, 1, 1.0000001, 2];
    lerps.forEach((lerp, i) => addFollower(engine, VIEWPORTS[i] ?? "main", { target, lerp }));

    await engine.advance(0);
    for (const name of VIEWPORTS) expect(pushed(engine, name)?.x).toBeCloseTo(0);

    await engine.advance(0.016);
    expect(VIEWPORTS.map((name) => pushed(engine, name)?.x)).toEqual([0, 100, 100, 100]);
  });
});

describe("CameraSystem — follow shares one reader per target", () => {
  it("two cameras follow the same target", async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(40);
    addFollower(engine, "main", { target });
    addFollower(engine, "minimap", { target, offsetX: 2 });

    await engine.advance(0.016);
    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(40);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(42);
  });

  it("a follow moved to a second target stops reading the first", async () => {
    const { engine, targets } = await makeScene();
    const first = targets.spawn(10);
    const second = targets.spawn(200);
    const cam = addFollower(engine, "main", { target: first });
    await engine.advance(0.016);
    expect(pushed(engine, "main")?.x).toBeCloseTo(10);

    addFollower(engine, "minimap", { target: first }); // keeps the first target read by another camera
    engine.addComponent(cam, FollowTarget, { entityId: unpackEntityId(second) });
    targets.move(first, 999);
    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(200);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(999);
  });

  it("removing the FollowTarget stops the follow and releases the target ref", async () => {
    const { engine, targets } = await makeScene();
    const target = targets.spawn(10);
    const cam = addFollower(engine, "main", { target });
    await engine.advance(0.016);
    expect(pushed(engine, "main")?.x).toBeCloseTo(10);

    const release = vi.spyOn(engine.inject("transform:2d"), "release");
    engine.removeComponent(cam, FollowTarget);
    targets.move(target, 500);
    await engine.advance(0.016);
    await engine.advance(0.016);
    expect(pushed(engine, "main")?.x).toBeCloseTo(10);
    expect(release).toHaveBeenCalledTimes(1); // the ref of the target goes back when nothing reads it
  });
});

describe("CameraSystem — follow and the state of the target", () => {
  it("a follower of a dormant pooled target moves toward the parked pose, one of an acquired target toward its pose", async () => {
    // Pin of today's behaviour: a dormant target keeps its last transform. CORE-DORMANCY flips it.
    const { engine, targets } = await makeScene();
    const poolDef = defineActorPool(targets.actor, { size: 2 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));
    const asleep = pool.acquire();
    const awake = pool.acquire();
    targets.move(asleep, 100);
    targets.move(awake, 200);
    primeReads(engine, asleep);
    primeReads(engine, awake);
    pool.release(asleep);
    await engine.advance(0.016); // the release is deferred to the end of this frame
    addFollower(engine, "main", { target: asleep, x: 5 });
    addFollower(engine, "minimap", { target: awake, x: 5 });

    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(100);
    expect(pushed(engine, "minimap")?.x).toBeCloseTo(200);
  });

  it("a frame with a transform follow calls neither getComponent nor hasComponent", async () => {
    const { engine, targets } = await makeScene();
    addFollower(engine, "main", { target: targets.spawn(100) });
    const spies = [vi.spyOn(engine, "getComponent"), vi.spyOn(engine, "hasComponent")];

    await engine.advance(0.016);

    expect(pushed(engine, "main")?.x).toBeCloseTo(100);
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
  });

  it("a camera stays put until the history of its target is committed, then follows", async () => {
    const { engine, targets } = await makeScene();
    addFollower(engine, "main", { target: targets.spawn(100, 0, 0, false), x: 5 });

    await engine.advance(0.016);
    expect(pushed(engine, "main")?.x).toBeCloseTo(5);

    await engine.advance(0.016);
    expect(pushed(engine, "main")?.x).toBeCloseTo(100);
  });

  it("at physicsHz 60 the camera reads the pose of the last fixed step, one step behind the target", async () => {
    const engine = await makeEngine({ physicsHz: 60 });
    const targets = await makeTargets(engine);
    const target = targets.spawn(0);
    let written = 0;
    engine.hooks.hook("engine:update", () => {
      written += 10;
      targets.move(target, written);
    });
    addFollower(engine, "main", { target });

    const seen: (number | undefined)[] = [];
    for (let step = 0; step < 4; step += 1) {
      await engine.advance(1 / 60);
      seen.push(pushed(engine, "main")?.x);
    }

    // The sample of a step does not hold the `engine:update` writes of that step.
    expect(written).toBe(40);
    expect(seen).toEqual([0, 10, 20, 30]);
  });
});
