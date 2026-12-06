/**
 * `useRaycast`, `useShapeCast` and `useOverlap` on a real physics3d engine. The physics step
 * writes each slot's result, so a handle reports the entity a query finds after one frame.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useEntityId } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { defineSystem } from "../../src/system/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import { useOverlap } from "../../../physics3d/src/composables/use-overlap";
import { useRaycast } from "../../../physics3d/src/composables/use-raycast";
import { useShapeCast } from "../../../physics3d/src/composables/use-shape-cast";
import type { Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const NO_ENTITY = 0n;
const ORIGIN = { x: 0, y: 0, z: 0 };
const WEST = { x: -5, y: 0, z: 0 };
const EAST = { x: 1, y: 0, z: 0 };
const BALL = { type: "sphere", radius: 0.5 } as const;
const BIG_BALL = { type: "sphere", radius: 1 } as const;
const CAP = 16;
const HALF = { halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  readonly errors: string[];
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  const failures: unknown[] = [];
  for (const handle of handles) {
    try {
      await handle.dispose();
    } catch (err: unknown) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
});

async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: ORIGIN, maxEntities: 64 }));
    // The first `advance` starts the engine: do it now, so each later `advance(1)` is one step.
    await handle.advance(1, DT);
    // Entity 0 has the id of the "no entity" value of a handle: fill it so a hit is told apart.
    handle.engine.createEntity();
    const errors: string[] = [];
    handle.engine.errors.on((event) => {
      if (event.level === "error" || event.level === "fatal") errors.push(event.code);
    });
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics3d"), errors };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/**
 * A static box of half-extent 0.5 centred on `(x, 0, 0)`. A query sees a new collider only after
 * one more step, so the box is stepped once before the call returns.
 */
async function box(world: World, x: number): Promise<EntityId> {
  const id = world.handle.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
  world.physics.addCollider(id, { shape: { type: "box", ...HALF } });
  await world.handle.advance(1, DT);
  return id;
}

/** One slot of each kind, all looking at the box on `(0, 0, 0)`. */
function slots(world: World) {
  return world.handle.engine.run(slotSet);
}

/** The same three slots, registered in the current context. */
function slotSet() {
  return {
    ray: useRaycast({ origin: () => WEST, direction: EAST }),
    cast: useShapeCast({ shape: BALL, origin: () => WEST, direction: EAST }),
    overlap: useOverlap({ shape: BALL, origin: () => ORIGIN }),
  };
}

/** What a handle reads when it holds no result. */
function resting(h: ReturnType<typeof slots>) {
  const { ray, cast, overlap } = h;
  return [ray.hit, ray.entity, cast.hit, cast.entity, overlap.count, overlap.entities.length];
}
const RESET = [false, NO_ENTITY, false, NO_ENTITY, 0, 0];

const Marker = defineComponent({ name: "Physics3dSlotMarker", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);
const Probe = defineActor(Prefab, () => {
  const id = useEntityId();
  const ray = useRaycast({ origin: () => WEST, direction: EAST, maxDist: 20 });
  return { id, ray };
});

describe("physics3d slot composables on the real engine", () => {
  it("useRaycast reports the entity, distance, normal and point of the hit after one step", async () => {
    const world = await openWorld();
    const wall = await box(world, 0);
    const ray = world.handle.engine.run(() =>
      useRaycast({ origin: () => WEST, direction: EAST, maxDist: 20 }),
    );
    expect(ray.hit).toBe(false);
    await world.handle.advance(1, DT);
    expect([ray.hit, ray.entity]).toEqual([true, wall]);
    expect(ray.distance).toBeCloseTo(4.5, 3);
    expect(ray.point.x).toBeCloseTo(-0.5, 3);
    expect(ray.normal.x).toBeCloseTo(-1, 3);
    expect(world.physics.castRay(WEST, EAST, 20)?.distance).toBeCloseTo(ray.distance, 5);
  });

  it("useRaycast without an origin casts from the world origin, and a miss resets the handle", async () => {
    const world = await openWorld();
    await box(world, 3);
    const state = { dir: EAST };
    const ray = world.handle.engine.run(() =>
      useRaycast({
        get direction() {
          return state.dir;
        },
        maxDist: 20,
      }),
    );
    await world.handle.advance(1, DT);
    expect([ray.hit, ray.distance]).toEqual([true, expect.closeTo(2.5, 3)]);
    state.dir = { x: -1, y: 0, z: 0 };
    await world.handle.advance(1, DT);
    expect([ray.hit, ray.entity, ray.distance, ray.point.x]).toEqual([false, NO_ENTITY, 0, 0]);
  });

  it("useShapeCast reports the entity and the time of impact of the sweep after one step", async () => {
    const world = await openWorld();
    const wall = await box(world, 0);
    const cast = world.handle.engine.run(() =>
      useShapeCast({ shape: BALL, origin: () => WEST, direction: EAST, maxDist: 20 }),
    );
    expect(cast.hit).toBe(false);
    await world.handle.advance(1, DT);
    expect([cast.hit, cast.entity]).toEqual([true, wall]);
    expect(cast.distance).toBeCloseTo(4, 3);
    expect(cast.normal.x).toBeCloseTo(-1, 3);
    const direct = world.physics.castShape(WEST, { x: 0, y: 0, z: 0, w: 1 }, EAST, BALL, 20);
    expect(cast.witnessA.x).toBeCloseTo(-0.5, 3);
    expect(cast.witnessB.x).toBeCloseTo(0.5, 3);
    expect(direct?.witnessB.x).toBeCloseTo(cast.witnessB.x, 5);
  });

  it("useOverlap counts the entities the shape touches and reuses its entities array", async () => {
    const world = await openWorld();
    const near = await box(world, 0.25);
    await box(world, 10);
    const state = { x: 0 };
    const overlap = world.handle.engine.run(() =>
      useOverlap({ shape: BALL, origin: () => ({ x: state.x, y: 0, z: 0 }) }),
    );
    const list = overlap.entities;
    expect(overlap.count).toBe(0);
    await world.handle.advance(1, DT);
    expect([overlap.count, [...overlap.entities]]).toEqual([1, [near]]);
    state.x = 50;
    await world.handle.advance(1, DT);
    expect([overlap.count, overlap.entities === list]).toEqual([0, true]);
  });

  it("useOverlap keeps maxResults entities, and never more than the 16 of the scratch", async () => {
    const world = await openWorld();
    for (let i = 0; i <= CAP; i += 1) await box(world, i * 0.01);
    const two = world.handle.engine.run(() =>
      useOverlap({ shape: BIG_BALL, origin: () => ORIGIN, maxResults: 2 }),
    );
    const many = world.handle.engine.run(() =>
      useOverlap({ shape: BIG_BALL, origin: () => ORIGIN, maxResults: 100 }),
    );
    await world.handle.advance(1, DT);
    expect([two.count, many.count]).toEqual([2, CAP]);
    expect([two.entities.length, many.entities.length]).toEqual([2, CAP]);
  });

  it("two engines each answer with their own world", async () => {
    const first = await openWorld();
    const second = await openWorld();
    const wallA = await box(first, 0);
    const a = slots(first);
    const b = slots(second);
    await first.handle.advance(1, DT);
    await second.handle.advance(1, DT);
    expect([a.ray.hit, a.ray.entity, a.overlap.count]).toEqual([true, wallA, 1]);
    expect(resting(b)).toEqual(RESET);
  });

  it("physics.step() writes the slot of a body created after the ray", async () => {
    const world = await openWorld();
    const ray = world.handle.engine.run(() => useRaycast({ origin: () => WEST, direction: EAST }));
    const wall = world.handle.engine.createEntity();
    world.physics.createBody(wall, { kind: "fixed", initialPosition: ORIGIN });
    world.physics.addCollider(wall, { shape: { type: "box", ...HALF } });
    world.physics.step(DT);
    expect([ray.hit, ray.entity]).toEqual([true, wall]);
  });

  it("dispose() stops the updates and every handle reads its reset state", async () => {
    const world = await openWorld();
    await box(world, 0);
    const h = slots(world);
    await world.handle.advance(1, DT);
    expect([h.ray.hit, h.cast.hit, h.overlap.count]).toEqual([true, true, 1]);
    h.ray.dispose();
    h.cast.dispose();
    h.overlap.dispose();
    expect(resting(h)).toEqual(RESET);
    await world.handle.advance(2, DT);
    expect(resting(h)).toEqual(RESET);
    expect(() => [h.ray, h.cast, h.overlap].forEach((slot) => slot.dispose())).not.toThrow();
  });

  it("a hit entity that is destroyed is gone from the next step result", async () => {
    const world = await openWorld();
    const wall = await box(world, 0);
    const h = slots(world);
    await world.handle.advance(1, DT);
    expect([h.ray.entity, h.cast.entity, h.overlap.count]).toEqual([wall, wall, 1]);
    expect(world.handle.engine.destroyEntity(wall)).toBe(true);
    await world.handle.advance(1, DT);
    expect(resting(h)).toEqual(RESET);
    expect([h.cast.distance, h.cast.normal.x, h.cast.witnessB.x]).toEqual([0, 0, 0]);
  });

  it("engine teardown resets every handle, and dispose() after it does not throw", async () => {
    const world = await openWorld();
    await box(world, 0);
    const h = slots(world);
    await world.handle.advance(1, DT);
    expect([h.ray.hit, h.cast.hit, h.overlap.count]).toEqual([true, true, 1]);
    await world.handle.dispose();
    expect(resting(h)).toEqual(RESET);
    expect(() => {
      h.ray.dispose();
      h.cast.dispose();
      h.overlap.dispose();
    }).not.toThrow();
    expect(world.errors).toEqual([]);
  });

  it("a slot registered in an actor stops updating when the actor despawns", async () => {
    const world = await openWorld();
    await box(world, 0);
    await world.handle.engine.use(Probe._plugin);
    const actors = world.handle.engine.run(() => useActor(Probe));
    const id = actors.spawn();
    const api = actors.getAll().find((item) => item.id === id);
    if (api === undefined) throw new Error("expected an actor instance");
    await world.handle.advance(1, DT);
    expect(api.ray.hit).toBe(true);
    actors.despawn(id);
    await world.handle.advance(1, DT);
    expect([api.ray.hit, api.ray.entity]).toEqual([false, NO_ENTITY]);
  });

  it("a ray registered before its target body reports that body after one step", async () => {
    const world = await openWorld();
    const ray = world.handle.engine.run(() =>
      useRaycast({ origin: () => WEST, direction: EAST, maxDist: 20 }),
    );
    const wall = world.handle.engine.createEntity();
    world.physics.createBody(wall, { kind: "fixed", initialPosition: ORIGIN });
    world.physics.addCollider(wall, { shape: { type: "box", ...HALF } });
    await world.handle.advance(1, DT);
    const seen = world.physics.castRay(WEST, EAST, 20)?.entity;
    expect([ray.hit, ray.entity, seen]).toEqual([true, wall, wall]);
  });

  it("two rays in one engine keep their own answers when one is disposed", async () => {
    const world = await openWorld();
    const wall = await box(world, 0);
    const away = { x: -1, y: 0, z: 0 };
    const rays = world.handle.engine.run(() => {
      const miss = useRaycast({ origin: () => WEST, direction: away, maxDist: 20 });
      const hit = useRaycast({ origin: () => WEST, direction: EAST, maxDist: 20 });
      return { hit, miss };
    });
    await world.handle.advance(1, DT);
    expect([rays.hit.hit, rays.hit.entity, rays.miss.hit]).toEqual([true, wall, false]);
    rays.miss.dispose();
    await world.handle.advance(1, DT);
    expect([rays.hit.hit, rays.hit.entity]).toEqual([true, wall]);
    expect([rays.miss.hit, rays.miss.entity]).toEqual([false, NO_ENTITY]);
  });

  it("slots registered in a system read their reset state after unuse", async () => {
    const world = await openWorld();
    await box(world, 0);
    let h: ReturnType<typeof slotSet> | undefined;
    const Sensor = defineSystem("Physics3dSlotSensor", () => {
      h = slotSet();
    });
    await world.handle.engine.use(Sensor());
    await world.handle.advance(1, DT);
    if (h === undefined) throw new Error("expected the slots");
    expect([h.ray.hit, h.cast.hit, h.overlap.count]).toEqual([true, true, 1]);
    await world.handle.engine.unuse("Physics3dSlotSensor");
    expect(resting(h)).toEqual(RESET);
    await world.handle.advance(1, DT);
    expect(resting(h)).toEqual(RESET);
  });
});
