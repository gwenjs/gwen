/**
 * The per-frame pose read of `useKinematicBody` and `moveKinematicByVelocity` fills one object
 * that the caller keeps, and the body still moves the same way. The reads go through the real
 * `physics2d` service on the real `gwen-core` WASM, at 60 Hz. A plain recording function wraps the
 * service's own `getPosition`: it keeps the `out` it receives and delegates, so the read is real.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";
import type { KinematicBodyHandle } from "../../../physics2d/src/types";

import { defineActor, definePrefab } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { useKinematicBody } from "../../../physics2d/src/composables/use-kinematic-body";
import { moveKinematicByVelocity } from "../../../physics2d/src/helpers/movement";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI, Physics2DPose } from "../../../physics2d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;

const Marker = defineComponent({
  name: "PhysicsKinematicReadOutMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  /** The `out` argument of every `getPosition` call, in call order. `undefined` when none was passed. */
  readonly outs: Array<Physics2DPose | undefined>;
}

const opened: World[] = [];

/** Every world a case opened is released. The first error is thrown after the loop. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const world of worlds) {
    try {
      await world.handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

/** A real physics2d engine with no gravity, whose `getPosition` records the `out` it gets. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    const physics = handle.engine.inject("physics2d");
    const outs: Array<Physics2DPose | undefined> = [];
    const read = physics.getPosition;
    physics.getPosition = (entityId, out) => {
      outs.push(out);
      return read.call(physics, entityId, out);
    };
    const world: World = { handle, physics, outs };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** The pose of a body, read with a fresh object so the recorder sees no `out`. */
function poseOf(world: World, id: EntityId): Physics2DPose {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found;
}

/** The distinct objects the recorder received. */
function distinct(outs: ReadonlyArray<Physics2DPose | undefined>): number {
  return new Set(outs).size;
}

/** A kinematic actor definition. Each factory run pushes its body handle to `bodies`. */
function kinematicActor(
  bodies: KinematicBodyHandle[],
  options?: Parameters<typeof useKinematicBody>[0],
) {
  return defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
    const body = useKinematicBody(options);
    bodies.push(body);
    return {};
  });
}

describe("physics2d kinematic pose read into a reused object (real wasm)", () => {
  it("useKinematicBody reads the pose into the same object on every frame and the body still moves", async () => {
    const world = await openWorld();
    const bodies: KinematicBodyHandle[] = [];
    const Mover = kinematicActor(bodies);
    await world.handle.engine.use(Mover._plugin);
    const id = Mover._plugin.spawn();
    bodies[0]?.setVelocity(120, -60);
    world.outs.length = 0;
    await world.handle.advance(4, STEP);
    // One read per frame, always into the one object the actor keeps.
    expect(world.outs).toHaveLength(4);
    expect(world.outs[0]).toBeDefined();
    expect(distinct(world.outs)).toBe(1);
    // The integration is unchanged: 120 and -60 units per second, 2 and -1 per frame. The aim of a
    // frame lands at the next physics step, so four frames leave three integrations in the pose.
    const pose = poseOf(world, id);
    expect(pose.x).toBeCloseTo(6, 2);
    expect(pose.y).toBeCloseTo(-3, 2);
  });

  it("useKinematicBody aims initialRotation in the first frame through the same object as the integration", async () => {
    const world = await openWorld();
    const bodies: KinematicBodyHandle[] = [];
    const Turned = kinematicActor(bodies, { initialRotation: Math.PI / 2 });
    await world.handle.engine.use(Turned._plugin);
    const id = Turned._plugin.spawn();
    bodies[0]?.setVelocity(60, 0);
    world.outs.length = 0;
    await world.handle.advance(3, STEP);
    // Frame 1 reads twice (the aim, then the integration), frames 2 and 3 once.
    expect(world.outs).toHaveLength(4);
    expect(world.outs[0]).toBeDefined();
    expect(distinct(world.outs)).toBe(1);
    const pose = poseOf(world, id);
    expect(pose.rotation).toBeCloseTo(Math.PI / 2, 3);
    expect(pose.x).toBeCloseTo(2, 2);
  });

  it("two kinematic actors each keep their own object and their own pose", async () => {
    const world = await openWorld();
    const bodies: KinematicBodyHandle[] = [];
    const Mover = kinematicActor(bodies);
    await world.handle.engine.use(Mover._plugin);
    const a = Mover._plugin.spawn();
    const b = Mover._plugin.spawn();
    bodies[0]?.setVelocity(60, 0);
    bodies[1]?.setVelocity(0, 120);
    world.outs.length = 0;
    await world.handle.advance(3, STEP);
    expect(world.outs).toHaveLength(6);
    expect(world.outs.every((out) => out !== undefined)).toBe(true);
    expect(distinct(world.outs)).toBe(2);
    expect(poseOf(world, a).x).toBeCloseTo(2, 2);
    expect(poseOf(world, a).y).toBeCloseTo(0, 2);
    expect(poseOf(world, b).x).toBeCloseTo(0, 2);
    expect(poseOf(world, b).y).toBeCloseTo(4, 2);
  });

  it("moveKinematicByVelocity reads the pose into one reused object across calls and moves the body", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "kinematic", 10, 20);
    world.outs.length = 0;
    moveKinematicByVelocity(world.physics, id, { x: 4, y: -2 }, 0.5);
    await world.handle.advance(1, STEP);
    expect(poseOf(world, id).x).toBeCloseTo(12, 3);
    expect(poseOf(world, id).y).toBeCloseTo(19, 3);
    moveKinematicByVelocity(world.physics, id, { x: 4, y: -2 }, 0.5);
    await world.handle.advance(1, STEP);
    expect(poseOf(world, id).x).toBeCloseTo(14, 3);
    expect(poseOf(world, id).y).toBeCloseTo(18, 3);
    // The two helper reads, around the fresh-object reads of `poseOf`.
    const reads = world.outs.filter((out) => out !== undefined);
    expect(reads).toHaveLength(2);
    expect(reads[0]).toBe(reads[1]);
  });

  it("moveKinematicByVelocity on an entity whose body was removed does not move it from an earlier pose", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "kinematic", 10, 20);
    world.outs.length = 0;
    moveKinematicByVelocity(world.physics, id, { x: 4, y: -2 }, 0.5);
    world.physics.removeBody(id);
    // The earlier read left (10, 20) in the object. With no body the helper writes nothing: a
    // stale read would aim a body that does not exist and throw PHYSICS2D:BODY_NOT_FOUND.
    moveKinematicByVelocity(world.physics, id, { x: 4, y: -2 }, 0.5);
    expect(world.physics.hasBody(id)).toBe(false);
    expect(world.outs).toHaveLength(2);
    expect(world.outs[0]).toBeDefined();
    expect(world.outs[1]).toBe(world.outs[0]);
    // An entity that never had a body takes the same path.
    const bare = world.handle.engine.createEntity();
    moveKinematicByVelocity(world.physics, bare, { x: 1, y: 1 }, 1);
    expect(world.physics.hasBody(bare)).toBe(false);
  });

  it("moveKinematicByVelocity moves a body in each of two engines from its own pose", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    a.physics.addRigidBody(idA, "kinematic", 10, 0);
    b.physics.addRigidBody(idB, "kinematic", 500, 0);
    a.outs.length = 0;
    b.outs.length = 0;
    // Interleaved: an object shared between the two helpers must not leak one pose into the other.
    moveKinematicByVelocity(a.physics, idA, { x: 1, y: 0 }, 2);
    moveKinematicByVelocity(b.physics, idB, { x: -1, y: 0 }, 2);
    await a.handle.advance(1, STEP);
    await b.handle.advance(1, STEP);
    expect(poseOf(a, idA).x).toBeCloseTo(12, 3);
    expect(poseOf(b, idB).x).toBeCloseTo(498, 3);
    expect(a.outs.filter((out) => out !== undefined)).toHaveLength(1);
    expect(b.outs.filter((out) => out !== undefined)).toHaveLength(1);
  });
});
