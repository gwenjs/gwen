/**
 * A 3D body with no `initialPosition` starts at the world pose of the actor's 3D node, at spawn
 * and at each pool acquire; a reused dynamic or kinematic body starts still.
 * Real WASM, public API (`#gwen/actor`, `@gwenjs/core/testing`, the physics3d composables).
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActor,
  useActorPool,
  useTransform3D,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const STEP = 1 / 60;
const Marker = defineComponent({
  name: "BodyStartPoseMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

type Kind = "dynamic" | "kinematic" | "static";
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened) await handle.dispose();
  opened.length = 0;
});

async function openWorld(): Promise<{ handle: RealEngineHandle; physics: Physics3DAPI }> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, maxEntities: 64 }));
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics3d") };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** Starts moving the body of life one: set by the factory, called by the test. */
type Mover = () => void;

/** An actor that stands at its spot (its 3D node) from the factory and on each pool acquire. */
function placed(kind: Kind, name: string, movers: Map<string, Mover>) {
  return defineActor(name, Prefab, (spot: Spot) => {
    const t = useTransform3D();
    t.setPosition(spot.x, spot.y, spot.z);
    onReset((next: Spot) => t.setPosition(next.x, next.y, next.z));
    if (kind === "dynamic") useDynamicBody({ gravityScale: 0 });
    else if (kind === "kinematic") {
      const handle = useKinematicBody();
      movers.set(name, () => handle.setVelocity(5, 0, 0));
    } else useStaticBody();
    useBoxCollider({ w: 1, h: 1, d: 1 });
  });
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function at(physics: Physics3DAPI, id: EntityId): string {
  const state = physics.getBodyState(id);
  if (state === undefined) return "no body";
  return `${round(state.position.x)},${round(state.position.y)},${round(state.position.z)}`;
}

function speed(physics: Physics3DAPI, id: EntityId): string {
  const state = physics.getBodyState(id);
  if (state === undefined) return "no body";
  const v = state.linearVelocity;
  return `${round(v.x)},${round(v.y)},${round(v.z)}`;
}

/** Spawns at node 1,2,3 and reads the body after 3 steps. */
async function spawnAt123(kind: Kind): Promise<string> {
  const { handle, physics } = await openWorld();
  const A = placed(kind, `body-start-spawn-${kind}`, new Map());
  await handle.engine.use(A._plugin);
  const id = handle.engine.run(() => useActor(A).spawn({ x: 1, y: 2, z: 3 }));
  await handle.advance(3, STEP);
  return at(physics, id);
}

/** Moves the body of life one to 4,4,4, releases it, acquires again at node 7,8,9. */
async function reuseAt789(kind: Kind): Promise<readonly [boolean, string, string]> {
  const { handle, physics } = await openWorld();
  const A = placed(kind, `body-start-reuse-${kind}`, new Map());
  await handle.engine.use(A._plugin);
  const Pool = defineActorPool(A, { size: 1 });
  await handle.engine.use(Pool.plugin);
  const pool = handle.engine.run(() => useActorPool(Pool));
  const first = handle.engine.run(() => pool.acquire({ x: 1, y: 2, z: 3 }));
  // The first life ends somewhere else.
  physics.setBodyState(first, { position: { x: 4, y: 4, z: 4 } });
  await handle.advance(3, STEP);
  const lifeOne = at(physics, first);
  pool.release(first);
  await handle.advance(2, STEP);
  const again = handle.engine.run(() => pool.acquire({ x: 7, y: 8, z: 9 }));
  await handle.advance(3, STEP);
  return [again === first, lifeOne, at(physics, again)];
}

/** Gives the body of life one a velocity, releases it, acquires again at node 7,8,9. */
async function reuseAfterVelocity(kind: "dynamic" | "kinematic") {
  const { handle, physics } = await openWorld();
  const movers = new Map<string, Mover>();
  const name = `body-start-speed-${kind}`;
  const A = placed(kind, name, movers);
  await handle.engine.use(A._plugin);
  const Pool = defineActorPool(A, { size: 1 });
  await handle.engine.use(Pool.plugin);
  const pool = handle.engine.run(() => useActorPool(Pool));
  const first = handle.engine.run(() => pool.acquire({ x: 1, y: 2, z: 3 }));
  if (kind === "dynamic") physics.setBodyState(first, { linearVelocity: { x: 5, y: 0, z: 0 } });
  movers.get(name)?.();
  await handle.advance(10, STEP);
  const lifeOne = at(physics, first);
  pool.release(first);
  await handle.advance(2, STEP);
  const again = handle.engine.run(() => pool.acquire({ x: 7, y: 8, z: 9 }));
  await handle.advance(3, STEP);
  return {
    movedInLifeOne: lifeOne !== "1,2,3",
    position: at(physics, again),
    velocity: speed(physics, again),
  };
}

const REUSED = [true, "4,4,4", "7,8,9"];
const STILL = { movedInLifeOne: true, position: "7,8,9", velocity: "0,0,0" };

describe("a 3D body starts at the pose of the actor's 3D node", () => {
  it("dynamic: spawn at node 1,2,3 -> body at 1,2,3", async () => {
    expect(await spawnAt123("dynamic")).toBe("1,2,3");
  });

  it("kinematic: spawn at node 1,2,3 -> body at 1,2,3", async () => {
    expect(await spawnAt123("kinematic")).toBe("1,2,3");
  });

  it("static: spawn at node 1,2,3 -> body at 1,2,3", async () => {
    expect(await spawnAt123("static")).toBe("1,2,3");
  });

  it("dynamic: reuse at node 7,8,9 -> body at 7,8,9", async () => {
    expect(await reuseAt789("dynamic")).toEqual(REUSED);
  });

  it("kinematic: reuse at node 7,8,9 -> body at 7,8,9", async () => {
    expect(await reuseAt789("kinematic")).toEqual(REUSED);
  });

  it("static: reuse at node 7,8,9 -> body at 7,8,9", async () => {
    expect(await reuseAt789("static")).toEqual(REUSED);
  });

  it("dynamic: reuse after a velocity -> at 7,8,9, velocity 0", async () => {
    expect(await reuseAfterVelocity("dynamic")).toEqual(STILL);
  });

  it("kinematic: reuse after a velocity -> at 7,8,9, velocity 0", async () => {
    expect(await reuseAfterVelocity("kinematic")).toEqual(STILL);
  });
});
