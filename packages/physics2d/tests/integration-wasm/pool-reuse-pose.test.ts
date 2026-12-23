/**
 * A reused 2D kinematic body takes the node pose written by `onReset` and starts still: the
 * velocities of the previous life are gone, a velocity set in `onReset` is kept.
 * Real WASM, public API (`#gwen/actor`, `@gwenjs/core/testing`, the physics2d composables).
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActorPool,
  useTransform,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
const Marker = defineComponent({
  name: "PoolReusePoseMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface Spot {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened) await handle.dispose();
  opened.length = 0;
});

async function openWorld(): Promise<{ handle: RealEngineHandle; physics: Physics2DAPI }> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics2d") };
  } finally {
    if (!installed) await handle.dispose();
  }
}

function pose(physics: Physics2DAPI, id: EntityId): string {
  const p = physics.getPosition(id);
  if (p === null) return "no body";
  const r = (n: number) => Math.round(n * 100) / 100;
  return `${r(p.x)},${r(p.y)} rot=${r(p.rotation)}`;
}

/** A kinematic actor at its spot; `inReset` runs in `onReset`, after the node is moved. */
function kinematic(
  name: string,
  life: { push: () => void },
  inReset?: (body: ReturnType<typeof useKinematicBody>) => void,
) {
  return defineActor(name, definePrefab([{ def: Marker, defaults: { v: 0 } }]), (spot: Spot) => {
    const t = useTransform();
    t.setPosition(spot.x, spot.y);
    t.rotateTo(spot.r);
    const body = useKinematicBody();
    life.push = () => {
      body.setVelocity(30, 0);
      body.setAngularVelocity(1);
    };
    onReset((next: Spot) => {
      t.setPosition(next.x, next.y);
      t.rotateTo(next.r);
      inReset?.(body);
    });
  });
}

describe("a reused 2D kinematic body starts still", () => {
  it("kinematic: reuse at 300,120 rot 0.7 -> body there, still", async () => {
    const { handle, physics } = await openWorld();
    const life = { push: () => {} };
    const A = kinematic("pool-reuse-pose-still", life);
    await handle.engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const first = handle.engine.run(() => pool.acquire({ x: 100, y: 50, r: 0 }));
    // Life one moves the body: velocity 30,0 and a turn of 1 rad/s.
    life.push();
    await handle.advance(10, STEP);
    const lifeOne = pose(physics, first);
    pool.release(first);
    await handle.advance(2, STEP);
    const again = handle.engine.run(() => pool.acquire({ x: 300, y: 120, r: 0.7 }));
    await handle.advance(4, STEP);
    expect([again === first, lifeOne !== "100,50 rot=0", pose(physics, again)]).toEqual([
      true,
      true,
      "300,120 rot=0.7",
    ]);
  });

  it("kinematic: a velocity set in onReset is kept", async () => {
    const { handle, physics } = await openWorld();
    const life = { push: () => {} };
    const A = kinematic("pool-reuse-pose-kept", life, (body) => body.setAngularVelocity(1));
    await handle.engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const first = handle.engine.run(() => pool.acquire({ x: 100, y: 50, r: 0 }));
    life.push(); // life one: setVelocity(30, 0) and a turn
    await handle.advance(10, STEP);
    pool.release(first);
    await handle.advance(2, STEP);
    const again = handle.engine.run(() => pool.acquire({ x: 300, y: 120, r: 0.7 }));
    await handle.advance(4, STEP);
    // x stays 300 (the life-one velocity is gone); the turn set in onReset is kept. The body
    // integrates in 3 of the 4 steps (the base drift, 301.5 = 3 x 0.5, shows the same count).
    const turned = Math.round((0.7 + 3 / 60) * 100) / 100;
    expect([again === first, pose(physics, again)]).toEqual([true, `300,120 rot=${turned}`]);
  });

  it("poseless reuse restarts a moved body at 0,0", async () => {
    const { handle, physics } = await openWorld();
    const life = { move: () => {} };
    const A = defineActor("pool-reuse-pose-none", definePrefab([Marker]), () => {
      const t = useTransform();
      useKinematicBody();
      life.move = () => {
        t.setPosition(300, 120);
        t.rotateTo(0.7);
      };
    });
    await handle.engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await handle.engine.use(Pool.plugin);
    const pool = handle.engine.run(() => useActorPool(Pool));
    const first = handle.engine.run(() => pool.acquire());
    life.move();
    await handle.advance(4, STEP);
    const lifeOne = pose(physics, first);
    pool.release(first);
    await handle.advance(2, STEP);
    const again = handle.engine.run(() => pool.acquire());
    await handle.advance(4, STEP);
    expect([again === first, lifeOne, pose(physics, again)]).toEqual([
      true,
      "300,120 rot=0.7",
      "0,0 rot=0",
    ]);
  });
});
