// packages/camera-core/tests/camera-system-query.test.ts
import { afterEach, describe, it, expect, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { unpackEntityId, type EntityId, type GwenEngine } from "@gwenjs/core";
import { defineActor, definePrefab, defineActorPool, useActorPool } from "@gwenjs/core/actor";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { Camera, CameraBounds, FollowTarget } from "../src/components.js";
import { getCameraStores } from "../src/camera-stores.js";
import { CameraSystem } from "../src/camera-system.js";

const openEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openEngines.length > 0) await openEngines.pop()?.stop();
});

/** The real engine, released in `afterEach`, with a pass-through spy on the deprecated `createLiveQuery`. */
async function makeEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 100 });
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
  /** Where the camera pushed for `viewport` sits on x after the frame. */
  function pushedX(engine: GwenEngine, viewport: string): number | undefined {
    return engine.inject("cameraManager").get(viewport)?.worldTransform.position.x;
  }

  it("a follower reaches a target referenced by index and generation", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    addCamera(engine, "main", { x: 0, follow: { target, offsetX: 10 } });

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(110);
  });

  it("follow reads the target without getComponent on the target entity", async () => {
    const engine = await makeEngine();
    await engine.use(CameraSystem());
    const target = addCamera(engine, undefined, { x: 100 });
    const control = addCamera(engine, undefined, { x: 50 });
    addCamera(engine, "main", { x: 0, follow: { target } });
    const spy = vi.spyOn(engine, "getComponent");

    await engine.advance(0.016);

    expect(pushedX(engine, "main")).toBeCloseTo(100);
    // The frame loops read every camera. The target is read as often as a camera nobody follows.
    // ER-2b replaces this comparison by the literal "no read of the target" check.
    const reads = (id: EntityId) =>
      spy.mock.calls.filter(([read, def]) => read === id && def === Camera).length;
    expect(reads(control)).toBeGreaterThan(0);
    expect(reads(target)).toBe(reads(control));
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
