/**
 * The 2D force rule of `useDynamicBody()` on the real wasm engine, the same as 3D: `applyForce` on
 * a disabled body does nothing, and a force left over from a disabled frame is dropped. A force no
 * frame has sent is dropped at `disable()` and at a pool release.
 * Gravity is 0, so any velocity comes from a force.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { onUpdate } from "#gwen/system";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const DT = 0.016;
const Marker = defineComponent({ name: "ForceRuleMarker", schema: { v: Types.u32 } });
const Pusher = defineActor(definePrefab([{ def: Marker, defaults: { v: 1 } }]), () =>
  useDynamicBody({ gravityScale: 0 }),
);
/** With no mass and no collider a body keeps a velocity of 0: this one weighs 1. */
const Heavy = defineActor("Heavy", definePrefab([{ def: Marker, defaults: { v: 1 } }]), () =>
  useDynamicBody({ gravityScale: 0, mass: 1 }),
);
/** Run once, by the next `onUpdate` of a pooled actor. */
let inFrame: (() => void) | undefined;
const Pooled = defineActor("Pooled", definePrefab([{ def: Marker, defaults: { v: 1 } }]), () => {
  onUpdate(() => {
    const run = inFrame;
    inFrame = undefined;
    run?.();
  });
  return useDynamicBody({ gravityScale: 0, mass: 1 });
});
/** One step of the 60 Hz world: a force of 60 on a mass of 1 adds a speed of 1. */
const STEP = 1 / 60;

describe("physics2d real wasm force rule", () => {
  let handle: RealEngineHandle;
  let id: EntityId;

  beforeEach(async () => {
    handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
    await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 }, maxEntities: 32 }));
    await handle.engine.use(Pusher._plugin);
    id = Pusher._plugin.spawn();
    // The first frame of a real engine runs no hook: warm it up so the next frames do.
    await handle.advance(1, DT);
  });

  afterEach(async () => {
    inFrame = undefined;
    await handle.dispose();
  });

  /** The actor's body handle. */
  function bodyOf() {
    const body = Pusher._instances.get(id)?.api;
    if (body === undefined) throw new Error("expected the actor instance");
    return body;
  }

  /** The body's velocity along x, read from the engine. */
  const velocityX = () => handle.engine.inject("physics2d").getLinearVelocity(id)?.x;

  it("applyForce on a disabled body does nothing", async () => {
    const body = bodyOf();
    body.disable();
    body.applyForce(100, 0);
    body.enable();
    await handle.advance(1, DT);
    expect(velocityX()).toBe(0);
  });

  it("a force left over from a disabled frame is dropped", async () => {
    const body = bodyOf();
    body.applyForce(100, 0);
    body.disable();
    await handle.advance(1, DT);
    body.enable();
    await handle.advance(1, DT);
    expect(velocityX()).toBe(0);
  });

  /** An actor of mass 1, and its handle. */
  async function spawnHeavy() {
    await handle.engine.use(Heavy._plugin);
    const heavy = Heavy._plugin.spawn();
    await handle.advance(1, STEP);
    const body = Heavy._instances.get(heavy)?.api;
    if (body === undefined) throw new Error("expected the actor instance");
    return { heavy, body };
  }

  /** A pool of two actors of mass 1. */
  async function openPool() {
    await handle.engine.use(Pooled._plugin);
    const definition = defineActorPool(Pooled, { size: 2 });
    await handle.engine.use(definition.plugin);
    const pool = handle.engine.run(() => useActorPool(definition));
    const pooled = (entity: EntityId) => {
      const body = Pooled._instances.get(entity)?.api;
      if (body === undefined) throw new Error("expected the pooled instance");
      return body;
    };
    return { pool, pooled };
  }

  const speedX = (entity: EntityId) =>
    handle.engine.inject("physics2d").getLinearVelocity(entity)?.x;
  const position = (entity: EntityId) => handle.engine.inject("physics2d").getPosition(entity);

  it("a pool release drops the unsent force of its own actor only", async () => {
    const { pool, pooled } = await openPool();
    const gone = pool.acquire();
    const other = pool.acquire();
    await handle.advance(1, STEP);
    const start = position(gone);
    inFrame = () => {
      pooled(gone).applyForce(60, 0);
      pooled(other).applyForce(60, 0);
      pool.release(gone);
    };
    await handle.advance(1, STEP);
    // The same slot: the next life of the released actor.
    expect(pool.acquire()).toBe(gone);
    await handle.advance(1, STEP);
    expect(speedX(gone)).toBe(0);
    expect(position(gone)).toEqual(start);
    expect(speedX(other)).toBeCloseTo(1, 5);
  });

  it("disable then enable before a frame drops the unsent force", async () => {
    const { heavy, body } = await spawnHeavy();
    body.applyForce(60, 0);
    body.disable();
    body.enable();
    await handle.advance(1, STEP);
    expect(speedX(heavy)).toBe(0);
  });

  it("after a drop a new force pushes by its own value only", async () => {
    const { heavy, body } = await spawnHeavy();
    body.applyForce(600, 0);
    body.disable();
    body.enable();
    body.applyForce(30, 0);
    await handle.advance(1, STEP);
    expect(speedX(heavy)).toBeCloseTo(0.5, 5);

    const { pool, pooled } = await openPool();
    const id = pool.acquire();
    await handle.advance(1, STEP);
    inFrame = () => {
      pooled(id).applyForce(600, 0);
      pool.release(id);
    };
    await handle.advance(1, STEP);
    expect(pool.acquire()).toBe(id);
    pooled(id).applyForce(30, 0);
    await handle.advance(1, STEP);
    expect(speedX(id)).toBeCloseTo(0.5, 5);
  });

  it("after a drop a force given at each frame adds the same speed each frame", async () => {
    const { heavy, body } = await spawnHeavy();
    body.applyForce(600, 0);
    body.disable();
    body.enable();
    const speeds: (number | undefined)[] = [];
    for (let frame = 0; frame < 4; frame += 1) {
      body.applyForce(60, 0);
      await handle.advance(1, STEP);
      speeds.push(speedX(heavy));
    }
    expect(speeds.map((speed) => speed?.toFixed(3))).toEqual(["1.000", "2.000", "3.000", "4.000"]);
  });
});
