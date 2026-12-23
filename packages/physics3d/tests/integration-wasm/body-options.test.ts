/**
 * `gravityScale` and `ccdEnabled` of `useDynamicBody` reach Rapier.
 * Real WASM, public API (`#gwen/actor`, `@gwenjs/core/testing`, the physics3d composables).
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import type { DynamicBodyOptions } from "@gwenjs/physics-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";
import type { DynamicBodyHandle } from "../../src/types/bodies";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const STEP = 1 / 60;
const GRAVITY = -9.81;
const RADIUS = 0.05;
const WALL_X = 5;
/** `y` after 60 steps under `GRAVITY`, scale 0.5. */
const HALF_FALL = -2.4627;
const Marker = defineComponent({
  name: "BodyOptionsMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened) await handle.dispose();
  opened.length = 0;
});

async function openWorld(gravityY: number) {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(
      Physics3DPlugin({ gravity: { x: 0, y: gravityY, z: 0 }, maxEntities: 64 }),
    );
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics3d") };
  } finally {
    if (!installed) await handle.dispose();
  }
}

type World = Awaited<ReturnType<typeof openWorld>>;

let actors = 0;

/** A small dynamic ball at the origin; `body()` is the handle of the last one made. */
async function ball(world: World, options: DynamicBodyOptions<"3d">) {
  let last: DynamicBodyHandle | undefined;
  actors += 1;
  const Ball = defineActor(`body-options-ball-${actors}`, Prefab, () => {
    last = useDynamicBody({ initialPosition: { x: 0, y: 0, z: 0 }, ...options });
    useSphereCollider({ radius: RADIUS });
  });
  await world.handle.engine.use(Ball._plugin);
  return {
    spawn: (): EntityId => world.handle.engine.run(() => useActor(Ball).spawn()),
    async pool() {
      const Pool = defineActorPool(Ball, { size: 1 });
      await world.handle.engine.use(Pool.plugin);
      return world.handle.engine.run(() => useActorPool(Pool));
    },
    body(): DynamicBodyHandle {
      if (last === undefined) throw new Error("no ball was made");
      return last;
    },
  };
}

function position(world: World, id: EntityId) {
  const state = world.physics.getBodyState(id);
  if (state === undefined) throw new Error("no body");
  return state.position;
}

/** `y` of a fresh ball after 60 steps. */
async function fall(options: DynamicBodyOptions<"3d">): Promise<number> {
  const world = await openWorld(GRAVITY);
  const id = (await ball(world, options)).spawn();
  await world.handle.advance(60, STEP);
  return position(world, id).y;
}

/** A thin wall across the x axis at `WALL_X`: kinematic, or dynamic and heavy. */
async function raiseWall(world: World, kind: "kinematic" | "dynamic"): Promise<void> {
  actors += 1;
  const Wall = defineActor(`body-options-wall-${actors}`, Prefab, () => {
    const initialPosition = { x: WALL_X, y: 0, z: 0 };
    if (kind === "kinematic") useKinematicBody({ initialPosition });
    else useDynamicBody({ mass: 1000, initialPosition });
    useBoxCollider({ w: 0.1, h: 10, d: 10 });
  });
  await world.handle.engine.use(Wall._plugin);
  world.handle.engine.run(() => useActor(Wall).spawn());
  await world.handle.advance(2, STEP);
}

/** A world with the wall, and a ball that flies at it at 200 m/s. */
async function range(kind: "kinematic" | "dynamic", ccdEnabled: boolean | undefined) {
  const world = await openWorld(0);
  await raiseWall(world, kind);
  const shot = await ball(world, {
    initialLinearVelocity: { x: 200 },
    ...(ccdEnabled === undefined ? {} : { ccdEnabled }),
  });
  return { world, shot };
}

/** `x` of the ball 15 steps after the shot. */
async function shoot(kind: "kinematic" | "dynamic", ccdEnabled?: boolean): Promise<number> {
  const { world, shot } = await range(kind, ccdEnabled);
  const id = shot.spawn();
  await world.handle.advance(15, STEP);
  return position(world, id).x;
}

describe("gravityScale of useDynamicBody", () => {
  it("zero scale stays put", async () => {
    expect(await fall({ gravityScale: 0 })).toBe(0);
  });

  it("half scale falls half as far", async () => {
    const half = await fall({ gravityScale: 0.5 });
    const one = await fall({ gravityScale: 1 });
    const none = await fall({});

    expect(one).toBeLessThan(-4.5);
    expect(half / one).toBeCloseTo(0.5, 3);
    expect(none).toBe(one);
  });

  it("negative scale rises", async () => {
    expect(await fall({ gravityScale: -1 })).toBeGreaterThan(4.5);
  });

  it("two engines keep their scale", async () => {
    const first = await openWorld(GRAVITY);
    const second = await openWorld(GRAVITY);
    const a = (await ball(first, { gravityScale: 0 })).spawn();
    const b = (await ball(second, { gravityScale: 0.5 })).spawn();
    for (let step = 0; step < 60; step += 1) {
      await first.handle.advance(1, STEP);
      await second.handle.advance(1, STEP);
    }

    expect(position(first, a).y).toBe(0);
    expect(position(second, b).y).toBeCloseTo(HALF_FALL, 3);
  });

  it("scale survives enable", async () => {
    const world = await openWorld(GRAVITY);
    const falling = await ball(world, { gravityScale: 0.5 });
    const id = falling.spawn();
    falling.body().disable();
    await world.handle.advance(2, STEP);
    falling.body().enable();
    await world.handle.advance(60, STEP);

    expect(position(world, id).y).toBeCloseTo(HALF_FALL, 3);
  });

  it("scale survives pool reuse", async () => {
    const world = await openWorld(GRAVITY);
    const pool = await (await ball(world, { gravityScale: 0.5 })).pool();
    const first = world.handle.engine.run(() => pool.acquire());
    await world.handle.advance(10, STEP);
    pool.release(first);
    await world.handle.advance(2, STEP);
    const again = world.handle.engine.run(() => pool.acquire());
    await world.handle.advance(60, STEP);

    expect(again).toBe(first);
    expect(position(world, again).y).toBeCloseTo(HALF_FALL, 3);
  });
});

describe("ccdEnabled of useDynamicBody", () => {
  it("ccd stops at a kinematic wall", async () => {
    expect(await shoot("kinematic", true)).toBeLessThan(WALL_X);
    expect(await shoot("kinematic")).toBeGreaterThan(WALL_X);
    expect(await shoot("kinematic", false)).toBeGreaterThan(WALL_X);
  });

  it("ccd stops at a dynamic wall", async () => {
    expect(await shoot("dynamic", true)).toBeLessThan(WALL_X);
    expect(await shoot("dynamic")).toBeGreaterThan(WALL_X);
    expect(await shoot("dynamic", false)).toBeGreaterThan(WALL_X);
  });

  it("ccd survives enable", async () => {
    const { world, shot } = await range("kinematic", true);
    const id = shot.spawn();
    shot.body().disable();
    shot.body().enable();
    // `disable` drops the colliders of the body; the sphere comes back by hand.
    world.physics.addCollider(id, { shape: { type: "sphere", radius: RADIUS }, colliderId: 9 });
    await world.handle.advance(15, STEP);

    expect(position(world, id).x).toBeLessThan(WALL_X);
  });

  it("ccd survives pool reuse", async () => {
    const { world, shot } = await range("kinematic", true);
    const pool = await shot.pool();
    const first = world.handle.engine.run(() => pool.acquire());
    await world.handle.advance(1, STEP);
    pool.release(first);
    await world.handle.advance(2, STEP);
    const again = world.handle.engine.run(() => pool.acquire());
    await world.handle.advance(15, STEP);

    expect(again).toBe(first);
    expect(position(world, again).x).toBeLessThan(WALL_X);
  });
});
