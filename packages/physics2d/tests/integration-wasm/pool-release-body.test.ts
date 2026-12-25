/**
 * A released pooled actor leaves the physics world and an acquire puts it back. Real WASM, 60 Hz,
 * public API only. A release is flushed at the end of a tick, so each one is followed by `advance`.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onEnable,
  onReset,
  useActorPool,
  useTransform,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { DynamicBodyHandle, Physics2DAPI, Physics2DConfig } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
/** The static ground is centred at y = 300 and 20 high: its top face is at y = 290. */
const GROUND_TOP = 290;
const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };
const FAR = 500;

const Marker = defineComponent({
  name: "PoolReleaseBodyMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** Where an actor of the pool stands, set at its spawn and on every acquire. */
interface Spot {
  readonly x: number;
  readonly y: number;
}

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  /** Contacts that started, as `[entityA, entityB]`, since the world opened. */
  readonly starts: ReadonlyArray<readonly [EntityId, EntityId]>;
}

const opened: World[] = [];

afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  for (const world of worlds) await world.handle.dispose();
});

/** A real physics2d engine that records every contact start. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    const starts: Array<readonly [EntityId, EntityId]> = [];
    handle.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) {
        if (contact.started) starts.push([contact.entityA, contact.entityB]);
      }
    });
    const world: World = { handle, physics: handle.engine.inject("physics2d"), starts };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A wide static ground, its top face at `GROUND_TOP`. */
function addGround(world: World): void {
  const ground = world.handle.engine.createEntity();
  world.physics.addRigidBody(ground, "fixed", 0, 300);
  world.physics.addBoxCollider(ground, 500, 10);
}

/** The actor stands at its `Spot` from its first life and after each acquire. */
function placeAt(spot: Spot): void {
  const transform = useTransform();
  transform.setPosition(spot.x, spot.y);
  onReset((next: Spot) => {
    transform.setPosition(next.x, next.y);
  });
}

function actor(setup: (spot: Spot) => void, name: string) {
  return defineActor(name, definePrefab([{ def: Marker, defaults: { v: 0 } }]), setup);
}

/** Registers `def` and a pool of `size` on the world's engine. */
async function openPool(world: World, def: ReturnType<typeof actor>, size: number) {
  const { engine } = world.handle;
  await engine.use(def._plugin);
  const poolDef = defineActorPool(def, { size });
  await engine.use(poolDef.plugin);
  const pool = engine.run(() => useActorPool(poolDef));
  return {
    acquire: (spot: Spot = { x: 0, y: 0 }) => pool.acquire(spot),
    release: (id: EntityId) => pool.release(id),
  };
}

/** A dynamic body of half-extent 0.5 at (x, y). */
function addBody(world: World, x: number, y: number, gravityScale: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", x, y, { gravityScale });
  world.physics.addBoxCollider(id, 0.5, 0.5);
  return id;
}

/** Contact starts the actor `id` took part in. */
function startsOf(world: World, id: EntityId): number {
  return world.starts.filter(([a, b]) => a === id || b === id).length;
}

function centreY(world: World, id: EntityId): number {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found.y;
}

async function moveAndSettle(world: World, id: EntityId, x: number): Promise<void> {
  world.physics.teleportBody(id, x, 0);
  await world.handle.advance(3, STEP);
}

/** A pooled 2 x 2 sensor, acquired, and a body that overlaps it when it stands at x = 0.5. */
async function sensorRig(name: string, otherX: number) {
  const world = await openWorld(NO_GRAVITY);
  const sensor = actor((spot) => {
    placeAt(spot);
    useBoxCollider({ w: 2, h: 2, sensor: true });
  }, name);
  const pool = await openPool(world, sensor, 1);
  const id = pool.acquire();
  return { world, pool, id, other: addBody(world, otherX, 0, 0) };
}

/** A pooled sensor on the actor body: frozen while dormant, one new start after acquire. */
async function sensorLeavesAndReturns(name: string, collider: () => unknown): Promise<void> {
  const world = await openWorld(NO_GRAVITY);
  const pool = await openPool(
    world,
    actor((spot) => {
      placeAt(spot);
      collider();
    }, name),
    1,
  );
  const id = pool.acquire();
  addBody(world, 0.5, 0, 0);
  pool.release(id);
  await world.handle.advance(3, STEP);
  // The release freezes the body of the actor: it is not removed.
  expect(world.physics.hasBody(id)).toBe(true);
  // The release is flushed after the first step, which already counted one start.
  const dormant = startsOf(world, id);

  expect(pool.acquire()).toBe(id);
  await world.handle.advance(5, STEP);
  expect(world.physics.hasBody(id)).toBe(true);
  expect(startsOf(world, id) - dormant).toBe(1);
}

describe("a pooled actor and the physics world", () => {
  it("a released pooled sensor gives no contact start on a new overlap", async () => {
    const { world, pool, id, other } = await sensorRig("release-sensor", FAR);
    await moveAndSettle(world, other, 0.5);
    expect(startsOf(world, id)).toBe(1);

    pool.release(id);
    await world.handle.advance(2, STEP);
    const before = startsOf(world, id);
    await moveAndSettle(world, other, FAR);
    await moveAndSettle(world, other, 0.5);
    expect(startsOf(world, id) - before).toBe(0);
  });

  it("a pooled sensor gives two starts over release and acquire", async () => {
    const { world, pool, id, other } = await sensorRig("two-starts", FAR);
    await moveAndSettle(world, other, 0.5);
    pool.release(id);
    await world.handle.advance(2, STEP);
    await moveAndSettle(world, other, FAR);
    await moveAndSettle(world, other, 0.5);
    await moveAndSettle(world, other, FAR);

    expect(pool.acquire()).toBe(id);
    await moveAndSettle(world, other, 0.5);
    expect(startsOf(world, id)).toBe(2);
  });

  it("acquire over an overlapping body gives one start", async () => {
    const { world, pool, id } = await sensorRig("acquire-overlap", 0.5);
    await world.handle.advance(3, STEP);
    expect(startsOf(world, id)).toBe(1);

    pool.release(id);
    await world.handle.advance(3, STEP);
    const dormant = startsOf(world, id);
    await world.handle.advance(3, STEP);
    expect(startsOf(world, id) - dormant).toBe(0);

    expect(pool.acquire()).toBe(id);
    await world.handle.advance(5, STEP);
    expect(startsOf(world, id) - dormant).toBe(1);
  });

  it("a pooled sphere sensor is frozen by a release and returns on acquire", () =>
    sensorLeavesAndReturns("sphere-sensor", () => useSphereCollider({ radius: 1, sensor: true })));

  it("a pooled capsule sensor is frozen by a release and returns on acquire", () =>
    sensorLeavesAndReturns("capsule-sensor", () =>
      useCapsuleCollider({ radius: 1, height: 2, sensor: true }),
    ));

  it("a released solid box lets a body fall and blocks it again after acquire", async () => {
    const world = await openWorld();
    const platform = actor((spot) => {
      placeAt(spot);
      useBoxCollider({ w: 200, h: 20 });
    }, "release-solid");
    const pool = await openPool(world, platform, 1);
    const id = pool.acquire();
    pool.release(id);
    await world.handle.advance(2, STEP);

    const falling = addBody(world, 0, -100, 1);
    await world.handle.advance(120, STEP);
    expect(centreY(world, falling)).toBeGreaterThan(100);

    expect(pool.acquire()).toBe(id);
    const dropped = addBody(world, 0, -100, 1);
    await world.handle.advance(240, STEP);
    // The top face is at y = -10 and the body has a half-height of 0.5.
    expect(centreY(world, dropped)).toBeCloseTo(-10.5, 0);
  });

  it("a pooled dynamic body with a box collider has one body per life", async () => {
    const dynamicThenBox = (spot: Spot) => {
      placeAt(spot);
      useDynamicBody({ fixedRotation: true });
      useBoxCollider({ w: 2, h: 2 });
    };
    const boxThenDynamic = (spot: Spot) => {
      placeAt(spot);
      useBoxCollider({ w: 2, h: 2 });
      useDynamicBody({ fixedRotation: true });
    };
    for (const [name, setup] of [
      ["dynamic-then-box", dynamicThenBox],
      ["box-then-dynamic", boxThenDynamic],
    ] as const) {
      const world = await openWorld();
      addGround(world);
      const pool = await openPool(world, actor(setup, name), 1);
      const id = pool.acquire();
      expect(world.physics.hasBody(id)).toBe(true);

      pool.release(id);
      await world.handle.advance(2, STEP);
      // The release freezes the body of the actor: it is not removed.
      expect(world.physics.hasBody(id)).toBe(true);

      expect(pool.acquire()).toBe(id);
      expect(world.physics.hasBody(id)).toBe(true);
      expect(world.physics.getBodyKind(id)).toBe("dynamic");
      await world.handle.advance(240, STEP);
      expect(centreY(world, id)).toBeCloseTo(GROUND_TOP - 1, 0);
    }
  });

  it("acquire enables a disabled body at the moved transform", async () => {
    const world = await openWorld(NO_GRAVITY);
    let body: DynamicBodyHandle | undefined;
    const mover = actor((spot) => {
      placeAt(spot);
      body = useDynamicBody({ gravityScale: 0 });
    }, "enable-moved");
    const pool = await openPool(world, mover, 1);
    const id = pool.acquire();
    if (body === undefined) throw new Error("expected the factory to run");
    body.disable();
    expect(world.physics.hasBody(id)).toBe(false);

    pool.release(id);
    await world.handle.advance(2, STEP);
    expect(pool.acquire({ x: 200, y: 30 })).toBe(id);
    expect(body.active).toBe(true);
    expect(world.physics.hasBody(id)).toBe(true);
    await world.handle.advance(1, STEP);
    const at = world.physics.getPosition(id);
    expect(at?.x).toBeCloseTo(200, 0);
    expect(at?.y).toBeCloseTo(30, 0);

    // The body is enabled once: a second enable changes nothing.
    body.enable();
    await world.handle.advance(1, STEP);
    expect(world.physics.getPosition(id)?.x).toBeCloseTo(200, 0);
  });

  it("a reuse that throws keeps a body with nothing to touch and the next acquire restores it once", async () => {
    // `onReset` runs before the body is back; a later `onEnable` runs after it.
    for (const where of ["reset", "enable"] as const) {
      const world = await openWorld(NO_GRAVITY);
      const failing = { value: false };
      const fail = () => {
        if (failing.value) throw new Error(`${where} failed`);
      };
      const pool = await openPool(
        world,
        actor((spot) => {
          placeAt(spot);
          useBoxCollider({ w: 2, h: 2, sensor: true });
          if (where === "reset") onReset(fail);
          else onEnable(fail);
        }, `${where}-throws`),
        1,
      );
      const id = pool.acquire();
      pool.release(id);
      await world.handle.advance(2, STEP);

      failing.value = true;
      expect(() => pool.acquire()).toThrow(`${where} failed`);
      expect(world.physics.hasBody(id)).toBe(true);
      addBody(world, 0.5, 0, 0);
      await world.handle.advance(3, STEP);
      expect(startsOf(world, id)).toBe(0);

      failing.value = false;
      expect(pool.acquire()).toBe(id);
      await world.handle.advance(3, STEP);
      expect(startsOf(world, id)).toBe(1);
    }
  });

  it("releasing one actor leaves the other actor of the pool in the simulation", async () => {
    const world = await openWorld();
    const platform = actor((spot) => {
      placeAt(spot);
      useBoxCollider({ w: 200, h: 20 });
    }, "two-instances");
    const pool = await openPool(world, platform, 2);
    const a = pool.acquire({ x: 0, y: 0 });
    const b = pool.acquire({ x: 1000, y: 0 });
    expect(b).not.toBe(a);

    pool.release(a);
    await world.handle.advance(2, STEP);
    expect(world.physics.hasBody(a)).toBe(true);
    expect(world.physics.hasBody(b)).toBe(true);

    const overA = addBody(world, 0, -100, 1);
    const overB = addBody(world, 1000, -100, 1);
    await world.handle.advance(240, STEP);
    expect(centreY(world, overA)).toBeGreaterThan(100);
    expect(centreY(world, overB)).toBeCloseTo(-10.5, 0);
    expect(startsOf(world, b)).toBeGreaterThan(0);
  });
});
