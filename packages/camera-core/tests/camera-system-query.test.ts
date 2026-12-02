// packages/camera-core/tests/camera-system-query.test.ts
import { afterEach, describe, it, expect, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type EntityId, type GwenEngine } from "@gwenjs/core";
import { defineActor, definePrefab, defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { Camera, CameraBounds, CameraPath, CameraShake, FollowTarget } from "../src/components.js";
import { getCameraStores } from "../src/camera-stores.js";
import { CameraSystem } from "../src/camera-system.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** The real engine, released in `afterEach`, with a pass-through spy on the deprecated `createLiveQuery`. */
async function makeEngine(maxEntities = 100): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities });
  openEngines.push(engine);
  liveQuerySpy.current = vi.spyOn(engine, "createLiveQuery");
  await engine.use(RenderHostPlugin());
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  engine.inject("viewportManager").set("minimap", { x: 0, y: 0, width: 1, height: 1 });
  return engine;
}

const liveQuerySpy: { current?: { mock: { calls: unknown[] } } } = {};

function expectNoLiveQuery(): void {
  expect(liveQuerySpy.current?.mock.calls).toEqual([]);
}

/** Where the camera pushed for `viewport` sits on x after the frame. */
function pushedX(engine: GwenEngine, viewport: string): number | undefined {
  return engine.inject("cameraManager").get(viewport)?.worldTransform.position.x;
}

function addCamera(
  engine: GwenEngine,
  viewport: string | undefined,
  fields: {
    x: number;
    y?: number;
    z?: number;
    priority?: number;
    active?: 0 | 1;
    bounded?: boolean;
    shake?: { trauma: number; decay?: number };
    path?: { x: number; y?: number; duration?: number; onComplete?: () => void };
    follow?: {
      target?: EntityId;
      lerp?: number;
      offsetX?: number;
      offsetY?: number;
      offsetZ?: number;
    };
  },
): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Camera, {
    active: fields.active ?? 1,
    priority: fields.priority ?? 0,
    projectionType: 0,
    x: fields.x,
    y: fields.y ?? 0,
    z: fields.z ?? 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    zoom: 1,
    fov: 1,
    near: -1,
    far: 1,
  });
  if (fields.bounded === true) {
    engine.addComponent(id, CameraBounds, {
      minX: -1000,
      maxX: 1000,
      minY: -1000,
      maxY: 1000,
      minZ: -1000,
      maxZ: 1000,
    });
  }
  if (fields.shake !== undefined) {
    engine.addComponent(id, CameraShake, {
      trauma: fields.shake.trauma,
      decay: fields.shake.decay ?? 0,
      maxX: 20,
      maxY: 20,
    });
  }
  if (fields.path !== undefined) {
    const { x, y, duration, onComplete } = fields.path;
    engine.addComponent(id, CameraPath, { index: 0, progress: 0 });
    getCameraStores(engine).paths.set(id, {
      waypoints: [{ position: { x, y: y ?? 0, z: 0 }, duration: duration ?? 0.001 }],
      opts: onComplete === undefined ? {} : { onComplete },
      elapsed: 0,
    });
  }
  if (fields.follow !== undefined) {
    const { target, lerp, offsetX, offsetY, offsetZ } = fields.follow;
    engine.addComponent(id, FollowTarget, {
      ...(target === undefined ? {} : { entityId: unpackEntityId(target) }),
      lerp: lerp ?? 1,
      offsetX: offsetX ?? 0,
      offsetY: offsetY ?? 0,
      offsetZ: offsetZ ?? 0,
    });
  }
  if (viewport !== undefined) getCameraStores(engine).viewports.set(id, viewport);
  return id;
}

describe("CameraSystem — which camera query order decides", () => {
  it("with equal priority the camera created later in the same archetype wins", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const activated: EntityId[] = [];
    engine.hooks.hook("camera:activate", (event) => activated.push(event.entityId));
    addCamera(engine, "main", { x: 1 });
    const second = addCamera(engine, "main", { x: 2 });

    await engine.advance(0.016);

    expect(activated).toEqual([second]);
    expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(2);
    expectNoLiveQuery();
  });

  it.each([
    { name: "plain created first", boundedFirst: false },
    { name: "bounded created first", boundedFirst: true },
  ])(
    "with equal priority across two archetypes the camera with the extra component wins ($name)",
    async ({ boundedFirst }) => {
      const engine = await makeEngine();
      await engine.use(CameraSystem());
      const activated: EntityId[] = [];
      engine.hooks.hook("camera:activate", (event) => activated.push(event.entityId));
      let plain: EntityId;
      let bounded: EntityId;
      if (boundedFirst) {
        bounded = addCamera(engine, "main", { x: 2, bounded: true });
        plain = addCamera(engine, "main", { x: 1 });
      } else {
        plain = addCamera(engine, "main", { x: 1 });
        bounded = addCamera(engine, "main", { x: 2, bounded: true });
      }

      await engine.advance(0.016);

      // Query order follows the archetype chunks, not the creation order: the chunk of the
      // entities that also hold CameraBounds comes last, and the last equal priority wins.
      expect(plain).not.toBe(bounded);
      expect(activated).toEqual([bounded]);
      expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(2);
      expectNoLiveQuery();
    },
  );

  it("pushes one state per viewport and skips active = 0 among several cameras", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    addCamera(engine, "main", { x: 5 });
    addCamera(engine, "minimap", { x: 7, bounded: true });
    addCamera(engine, "minimap", { x: 9, active: 0 });

    await engine.advance(0.016);

    const cameras = engine.inject("cameraManager");
    expect(cameras.get("main")?.worldTransform.position.x).toBeCloseTo(5);
    expect(cameras.get("minimap")?.worldTransform.position.x).toBeCloseTo(7);
    expectNoLiveQuery();
  });
});

describe("CameraSystem — reads cameras through the chunk store", () => {
  it("never calls the deprecated createLiveQuery", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    addCamera(engine, "main", { x: 1 });

    await engine.advance(0.016);

    expectNoLiveQuery();
    expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(1);
  });

  it("does not take the per-entity query path during a frame", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    addCamera(engine, "main", { x: 1 });
    addCamera(engine, "minimap", { x: 2, bounded: true });

    await engine.advance(0.016);
    await engine.advance(0.016);

    expect(codes).not.toContain("CORE:QUERY_PER_ENTITY_PATH");
    expectNoLiveQuery();
  });
});

describe("CameraSystem — follow through Types.entity", () => {
  it("a follower reaches a target referenced by index and generation", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    addCamera(engine, "main", { x: 0, follow: { target, offsetX: 10 } });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(110);
  });

  it("follow resolves the target with no getComponent call", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    addCamera(engine, "main", { x: 0, follow: { target, offsetX: 10 } });
    const spy = vi.spyOn(engine, "getComponent");

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(110);
    expect(spy.mock.calls.length).toBe(0);
  });

  it("a follower reads x, y and z of its target with a partial lerp", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100, y: 40, z: 30 });
    addCamera(engine, "main", {
      x: 0,
      follow: { target, lerp: 0.5, offsetX: 10, offsetY: 4, offsetZ: 2 },
    });

    await engine.advance(0.016);

    // x + (target + offset - x) * lerp, on each lane.
    const position = engine.inject("cameraManager").get("main")?.worldTransform.position;
    expect(position?.x).toBeCloseTo(55);
    expect(position?.y).toBeCloseTo(22);
    expect(position?.z).toBeCloseTo(16);
  });

  it("each follower reads the columns of the chunk that holds its own target", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    // Two archetypes: Camera only, and Camera + CameraBounds. Each target is row 0 of its chunk.
    const plainTarget = addCamera(engine, undefined, { x: 100 });
    const boundedTarget = addCamera(engine, undefined, { x: 300, bounded: true });
    addCamera(engine, "main", { x: 0, follow: { target: plainTarget } });
    addCamera(engine, "minimap", { x: 0, follow: { target: boundedTarget } });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(100);
    expect(pushedX(engine, "minimap")).toBeCloseTo(300);
  });

  it("a follower of a destroyed target stays and a second follower of a live target moves", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    const gone = addCamera(engine, undefined, { x: 100 });
    const alive = addCamera(engine, undefined, { x: 200 });
    addCamera(engine, "main", { x: 5, follow: { target: gone } });
    addCamera(engine, "minimap", { x: 0, follow: { target: alive } });
    engine.destroyEntity(gone);

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(5);
    expect(pushedX(engine, "minimap")).toBeCloseTo(200);
    expect(codes).toEqual([]);
  });

  it("a reused entity index is not followed through the old generation", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const old = addCamera(engine, undefined, { x: 100 });
    engine.destroyEntity(old);
    const reused = addCamera(engine, undefined, { x: 300 });
    expect(unpackEntityId(reused).index).toBe(unpackEntityId(old).index);
    expect(unpackEntityId(reused).generation).not.toBe(unpackEntityId(old).generation);
    addCamera(engine, "main", { x: 5, follow: { target: old } });
    addCamera(engine, "minimap", { x: 0, follow: { target: reused } });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(5);
    expect(pushedX(engine, "minimap")).toBeCloseTo(300);
  });

  it("a FollowTarget added without entityId follows nothing", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const first = addCamera(engine, undefined, { x: 999 });
    expect(unpackEntityId(first)).toEqual({ index: 0, generation: 0 });
    addCamera(engine, "main", { x: 5, follow: {} });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(5);
  });

  it("two engines follow their own target for the same entity ids", async () => {
    const a = await makeEngine();
    const b = await makeEngine();
    await a.use(CameraSystem());
    await b.use(CameraSystem());
    const targetA = addCamera(a, undefined, { x: 100 });
    const targetB = addCamera(b, undefined, { x: 200 });
    expect(targetA).toBe(targetB);
    addCamera(a, "main", { x: 0, follow: { target: targetA } });
    addCamera(b, "main", { x: 0, follow: { target: targetB } });

    await a.advance(0.016);
    await b.advance(0.016);

    expect(pushedX(a, "main")).toBeCloseTo(100);
    expect(pushedX(b, "main")).toBeCloseTo(200);
  });

  it("a target without Camera is not followed", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const bare = engine.createEntity();
    const real = addCamera(engine, undefined, { x: 100 });
    addCamera(engine, "main", { x: 5, follow: { target: bare } });
    addCamera(engine, "minimap", { x: 0, follow: { target: real } });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(5);
    expect(pushedX(engine, "minimap")).toBeCloseTo(100);
  });
});

describe("CameraSystem — follow and a dormant pooled target", () => {
  it("a follower of a dormant pooled target stays and a follower of a live target moves", async () => {
    const engine = await makeEngine();
    const Prefab = definePrefab([
      {
        def: Camera,
        defaults: {
          active: 0,
          priority: 0,
          projectionType: 0,
          x: 0,
          y: 0,
          z: 0,
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          zoom: 1,
          fov: 1,
          near: -1,
          far: 1,
        },
      },
    ]);
    const PooledCamera = defineActor("PooledCameraTarget", Prefab, () => {});
    await engine.use(PooledCamera._plugin);
    const poolDef = defineActorPool(PooledCamera, { size: 2 });
    await engine.use(poolDef.plugin);
    await engine.use(CameraSystem());
    const pool = engine.run(() => useActorPool(poolDef));
    const asleep = pool.acquire();
    const awake = pool.acquire();
    engine.addComponent(asleep, Camera, { x: 100 });
    engine.addComponent(awake, Camera, { x: 200 });
    pool.release(asleep);
    await engine.advance(0.016); // the release is deferred to the end of this frame
    addCamera(engine, "main", { x: 5, follow: { target: asleep } });
    addCamera(engine, "minimap", { x: 0, follow: { target: awake } });

    await engine.advance(0.016);

    expect(engine.hasComponent(asleep, Camera)).toBe(true);
    expect(engine.inject("cameraManager").get("main")?.worldTransform.position.x).toBeCloseTo(5);
    expect(engine.inject("cameraManager").get("minimap")?.worldTransform.position.x).toBeCloseTo(
      200,
    );
  });
});

describe("CameraSystem — a frame reads no component by entity id", () => {
  /** Spies installed after the scene is built: only the frame is observed. */
  function spyOnReads(engine: GwenEngine) {
    return [vi.spyOn(engine, "getComponent"), vi.spyOn(engine, "hasComponent")];
  }

  /** A memory growth during setup warns `CORE:MEMORY_VIEW_DETACHED`: not what these tests look for. */
  function errorCodes(codes: readonly string[]): string[] {
    return codes.filter((code) => code !== "CORE:MEMORY_VIEW_DETACHED");
  }

  function readCount(spies: readonly { mock: { calls: unknown[] } }[]): number {
    return spies.reduce((total, spy) => total + spy.mock.calls.length, 0);
  }

  it("a frame with follow, path, bounds and shake calls neither getComponent nor hasComponent", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    const follower = addCamera(engine, "main", { x: 0, follow: { target } });
    addCamera(engine, "minimap", { x: 0, path: { x: 40 } });
    const hud = addCamera(engine, "hud", { x: 5000, bounded: true });
    const shaken = addCamera(engine, "shaken", { x: 7, shake: { trauma: 1 } });
    engine.inject("viewportManager").set("hud", { x: 0, y: 0, width: 1, height: 1 });
    engine.inject("viewportManager").set("shaken", { x: 0, y: 0, width: 1, height: 1 });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    const cameras = engine.inject("cameraManager");
    expect(cameras.get("main")?.worldTransform.position.x).toBeCloseTo(100);
    expect(cameras.get("minimap")?.worldTransform.position.x).toBeCloseTo(40);
    expect(cameras.get("hud")?.worldTransform.position.x).toBeCloseTo(1000);
    expect(cameras.get("shaken")?.worldTransform.position.x).not.toBeCloseTo(7);
    const reads = readCount(spies);
    // The frame wrote its result back to the Camera columns; the shake stays out of them.
    expect(engine.getComponent(follower, Camera)?.x).toBeCloseTo(100);
    expect(engine.getComponent(hud, Camera)?.x).toBeCloseTo(1000);
    expect(engine.getComponent(shaken, Camera)?.x).toBeCloseTo(7);
    expect(reads).toBe(0);
  });

  it("a path that ends in the frame is removed, calls onComplete once and raises no stale lookup", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    let completed = 0;
    const other = addCamera(engine, "minimap", { x: 3 });
    const cam = addCamera(engine, "main", {
      x: 0,
      path: {
        x: 40,
        onComplete: () => {
          completed += 1;
        },
      },
    });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);
    const reads = readCount(spies);
    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(40);
    expect(pushedX(engine, "minimap")).toBeCloseTo(3);
    expect(completed).toBe(1);
    expect(getCameraStores(engine).paths.has(cam)).toBe(false);
    expect(engine.hasComponent(cam, CameraPath)).toBe(false);
    expect(engine.hasComponent(other, Camera)).toBe(true);
    expect(errorCodes(codes)).toEqual([]);
    expect(reads).toBe(0);
  });

  it("a path in progress stores its progress and moves the camera by its ratio", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const cam = addCamera(engine, "main", { x: 0, path: { x: 40, duration: 0.032 } });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    const reads = readCount(spies);
    expect(pushedX(engine, "main")).toBeCloseTo(20);
    expect(engine.getComponent(cam, CameraPath)?.progress).toBeCloseTo(0.5);
    expect(engine.hasComponent(cam, CameraPath)).toBe(true);
    expect(reads).toBe(0);
  });

  it("a stored path with no CameraPath component is ignored and the camera keeps its own position", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    // The public `setCameraPath` writes only the store: no `CameraPath` component is added.
    const cam = addCamera(engine, "main", { x: 12 });
    getCameraStores(engine).paths.set(cam, {
      waypoints: [{ position: { x: 40, y: 0, z: 0 }, duration: 1 }],
      opts: {},
      elapsed: 0,
    });
    addCamera(engine, "minimap", { x: 3, path: { x: 90, duration: 10 } });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(12);
    expect(pushedX(engine, "minimap")).toBeCloseTo(3.14, 2); // 3 + (90 - 3) * 0.016 / 10 = 3.1392
    expect(errorCodes(codes)).toEqual([]);
    expect(getCameraStores(engine).paths.get(cam)?.elapsed).toBe(0);
    expect(readCount(spies)).toBe(0);
  });

  it("a camera that gains FollowTarget after a frame follows from the next frame", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    const cam = addCamera(engine, "main", { x: 0 });
    const spies = spyOnReads(engine);
    await engine.advance(0.016);
    expect(pushedX(engine, "main")).toBeCloseTo(0);

    engine.addComponent(cam, FollowTarget, {
      entityId: unpackEntityId(target),
      lerp: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
    });
    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(100);
    expect(readCount(spies)).toBe(0);
  });

  it("a destroyed camera is not read and the other cameras still push", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    const gone = addCamera(engine, "main", { x: 1 });
    addCamera(engine, "minimap", { x: 2 });
    await engine.advance(0.016);
    engine.destroyEntity(gone);
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    expect(engine.inject("cameraManager").get("main")).toBeUndefined();
    expect(pushedX(engine, "minimap")).toBeCloseTo(2);
    expect(errorCodes(codes)).toEqual([]);
    expect(readCount(spies)).toBe(0);
  });

  it("an onComplete that spawns an entity does not break the frame", async () => {
    const engine = await makeEngine();
    const codes: string[] = [];
    engine.errors.on((event) => codes.push(event.code));
    await engine.use(CameraSystem());
    let spawned: EntityId | undefined;
    addCamera(engine, "main", {
      x: 0,
      path: { x: 40, onComplete: () => (spawned = engine.createEntity()) },
    });
    addCamera(engine, "minimap", { x: 6 });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    expect(spawned).toBeDefined();
    expect(pushedX(engine, "main")).toBeCloseTo(40);
    expect(pushedX(engine, "minimap")).toBeCloseTo(6);
    expect(errorCodes(codes)).toEqual([]);
    expect(readCount(spies)).toBe(0);
  });

  it("a camera destroyed by an onComplete callback is removed when the pass ends", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const victims: EntityId[] = [];
    // Same archetype (Camera + CameraPath), the victim is created after the camera that destroys it.
    addCamera(engine, "main", {
      x: 0,
      path: {
        x: 40,
        onComplete: () => {
          for (const victim of victims) engine.destroyEntity(victim);
        },
      },
    });
    const created = addCamera(engine, "minimap", { x: 9, path: { x: 90, duration: 10 } });
    victims.push(created);
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    const reads = readCount(spies);
    // The callback runs inside the open chunk loop: the destroy waits for the loop to close, so
    // the victim, which the pass has not reached yet, is still read and pushed in this frame.
    // First waypoint, no previous x: 9 + (90 - 9) * 0.016 / 10 = 9.1296.
    expect(pushedX(engine, "main")).toBeCloseTo(40);
    expect(pushedX(engine, "minimap")).toBeCloseTo(9.13, 2);
    expect(engine.hasComponent(created, Camera)).toBe(false);
    expect(reads).toBe(0);
  });

  it("a camera created on a recycled entity index keeps its own follow, bounds, shake and path", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 2000 });
    const oldA = addCamera(engine, undefined, { x: 1 });
    const oldB = addCamera(engine, undefined, { x: 1 });
    engine.destroyEntity(oldA);
    engine.destroyEntity(oldB);
    const full = addCamera(engine, "main", {
      x: 0,
      bounded: true,
      shake: { trauma: 1 },
      follow: { target },
    });
    const walker = addCamera(engine, "minimap", { x: 0, path: { x: 40 } });
    expect(unpackEntityId(full).generation).toBeGreaterThan(0);
    expect(unpackEntityId(walker).generation).toBeGreaterThan(0);
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    // Follow reaches 2000, the bounds clamp it to 1000, the shake moves the pushed state by 20 at most.
    const clamped = pushedX(engine, "main") ?? 0;
    expect(clamped).not.toBeCloseTo(1000);
    expect(Math.abs(clamped - 1000)).toBeLessThanOrEqual(20);
    expect(pushedX(engine, "minimap")).toBeCloseTo(40);
    expect(readCount(spies)).toBe(0);
  });

  it("a camera holding FollowTarget and CameraPath follows and does not advance its path", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    const cam = addCamera(engine, "main", { x: 0, follow: { target }, path: { x: 40 } });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    const reads = readCount(spies);
    expect(pushedX(engine, "main")).toBeCloseTo(100);
    expect(getCameraStores(engine).paths.get(cam)?.elapsed).toBe(0);
    expect(engine.hasComponent(cam, CameraPath)).toBe(true);
    expect(reads).toBe(0);
  });

  it("a follower reaches a target in the second chunk of its archetype", async () => {
    // CHUNK_ROWS is 1024: the 1 025th camera of one archetype opens a second chunk.
    const engine = await makeEngine(2048);
    await engine.use(CameraSystem());
    for (let i = 0; i < 1024; i += 1) addCamera(engine, undefined, { x: i });
    const target = addCamera(engine, undefined, { x: 250 });
    addCamera(engine, "main", { x: 0, follow: { target } });
    const spies = spyOnReads(engine);

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(250);
    expect(readCount(spies)).toBe(0);
  });

  it("two engines read their own cameras with no getComponent call", async () => {
    const a = await makeEngine();
    const b = await makeEngine();
    await a.use(CameraSystem());
    await b.use(CameraSystem());
    const targetA = addCamera(a, undefined, { x: 100 });
    const targetB = addCamera(b, undefined, { x: 200 });
    addCamera(a, "main", { x: 0, follow: { target: targetA } });
    addCamera(b, "main", { x: 0, follow: { target: targetB } });
    const spiesA = spyOnReads(a);
    const spiesB = spyOnReads(b);

    await a.advance(0.016);
    await b.advance(0.016);

    expect(pushedX(a, "main")).toBeCloseTo(100);
    expect(pushedX(b, "main")).toBeCloseTo(200);
    expect(readCount(spiesA) + readCount(spiesB)).toBe(0);
  });
});
