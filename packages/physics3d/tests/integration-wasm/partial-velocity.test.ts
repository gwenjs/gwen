/**
 * `setLinearVelocity` and `setAngularVelocity` with axes left out. Real WASM, no mock.
 * These tests pin what the two calls do today, oddities included.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import type { Vec3 } from "@gwenjs/math";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";
import type { Physics3DBodyOptions } from "../../src/types/bodies";

const DT = 1 / 60;
const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
const AXES = ["x", "y", "z"] as const;

/** Non-zero and different on each axis, so a lost or swapped axis shows. */
const START = { linear: { x: 1, y: 2, z: 3 }, angular: { x: 4, y: 5, z: 6 } };
const MOVING = { initialLinearVelocity: START.linear, initialAngularVelocity: START.angular };

/** One and two axes given. */
const PARTS: Array<Partial<Vec3>> = [
  { x: 7 },
  { y: 8 },
  { z: 9 },
  { x: 7, y: 8 },
  { x: 7, z: 9 },
  { y: 8, z: 9 },
];

const KINDS = ["linear", "angular"] as const;
type Kind = (typeof KINDS)[number];

const Marker = defineComponent({
  name: "PartialVelocityMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  readonly disabled: Array<{ entity: EntityId; reason: string }>;
  readonly contacts: { count: number };
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0, opened.length)) await handle.dispose();
});

async function openWorld(gravityY = -20): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
  let installed = false;
  try {
    await handle.engine.use(
      Physics3DPlugin({ gravity: { x: 0, y: gravityY, z: 0 }, maxEntities: 64 }),
    );
    const disabled: World["disabled"] = [];
    const contacts = { count: 0 };
    handle.engine.hooks.hook("physics3d:body-disabled", ({ entity, reason }) => {
      disabled.push({ entity, reason });
    });
    handle.engine.hooks.hook("physics:collision", (events) => {
      contacts.count += events.length;
    });
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics3d"), disabled, contacts };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A box body on `id`. Dynamic unless the options say otherwise. */
function addBox(world: World, id: EntityId, options: Physics3DBodyOptions = {}): EntityId {
  world.physics.createBody(id, { kind: "dynamic", ...options });
  world.physics.addCollider(id, { shape: BOX });
  return id;
}

function box(world: World, options: Physics3DBodyOptions = {}): EntityId {
  return addBox(world, world.handle.engine.createEntity(), options);
}

function set(world: World, kind: Kind, id: EntityId, velocity: Partial<Vec3>): boolean {
  return kind === "linear"
    ? world.physics.setLinearVelocity(id, velocity)
    : world.physics.setAngularVelocity(id, velocity);
}

/** Both velocities of the body. */
function read(world: World, id: EntityId) {
  return {
    linear: world.physics.getLinearVelocity(id),
    angular: world.physics.getAngularVelocity(id),
  };
}

function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

async function eachAxisLeftOutIsKept(kind: Kind): Promise<void> {
  const world = await openWorld();
  const id = box(world);
  for (const part of PARTS) {
    set(world, kind, id, START[kind]);
    const answer = set(world, kind, id, part);
    expect([part, answer, read(world, id)[kind]]).toEqual([
      part,
      true,
      { ...START[kind], ...part },
    ]);
  }
}

/** After `moment` changed the body, a set of `x` alone keeps the `y` and `z` of that moment. */
function expectKept(world: World, id: EntityId): void {
  for (const kind of KINDS) {
    const before = read(world, id)[kind];
    // The moment moved every kept axis away from its start: a stale value would show.
    expect(before?.y).not.toBe(START[kind].y);
    expect(before?.z).not.toBe(START[kind].z);
    expect(set(world, kind, id, { x: 11 })).toBe(true);
    expect(read(world, id)[kind]).toEqual({ ...before, x: 11 });
  }
}

async function nonFiniteDisables(kind: Kind): Promise<void> {
  const world = await openWorld();
  const twin = await openWorld();
  const witnessAt = { initialPosition: { x: 0, y: 50, z: 0 }, ...MOVING };
  const witness = box(world, witnessAt);
  const twinWitness = box(twin, witnessAt);
  const expected: World["disabled"] = [];
  let column = 0;
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    for (const axis of AXES) {
      column += 1;
      const id = box(world, { initialPosition: { x: 10 * column, y: 5, z: 0 }, ...MOVING });
      const label = `${axis}=${value}`;

      expect(set(world, kind, id, { [axis]: value })).toBe(true);
      const after = world.physics.getBodyState(id);
      expect([label, read(world, id)]).toEqual([
        label,
        { ...START, [kind]: { ...START[kind], [axis]: value } },
      ]);

      await world.handle.advance(1, DT);
      await twin.handle.advance(1, DT);
      expected.push({ entity: id, reason: "non-finite" });
      expect([label, world.disabled]).toEqual([label, expected]);
      // A bad linear velocity stays on the body. A bad angular one clears both velocities.
      const zero = { x: 0, y: 0, z: 0 };
      expect([label, world.physics.getBodyState(id)]).toEqual([
        label,
        kind === "linear" ? after : { ...after, linearVelocity: zero, angularVelocity: zero },
      ]);
      expect(world.physics.getBodyState(witness)).toEqual(twin.physics.getBodyState(twinWitness));
    }
  }
}

describe("a velocity set on one or two axes", () => {
  it("linear: each axis left out is kept", async () => {
    await eachAxisLeftOutIsKept("linear");
  });

  it("angular: each axis left out is kept", async () => {
    await eachAxisLeftOutIsKept("angular");
  });

  it("undefined is left out, 0 is written, {} changes nothing", async () => {
    const world = await openWorld();
    const id = box(world);
    for (const kind of KINDS) {
      for (const axis of AXES) {
        set(world, kind, id, START[kind]);
        const call: Partial<Vec3> = { x: 0, y: 0, z: 0 };
        // An own property set to `undefined`, which `Partial<Vec3>` refuses in a literal.
        Object.assign(call, { [axis]: undefined });
        expect(set(world, kind, id, call)).toBe(true);
        expect(read(world, id)[kind]).toEqual({ x: 0, y: 0, z: 0, [axis]: START[kind][axis] });
      }
      set(world, kind, id, START[kind]);
      expect(set(world, kind, id, {})).toBe(true);
      expect(read(world, id)[kind]).toEqual(START[kind]);
    }
  });

  it("keeps the velocity after a gravity step", async () => {
    const world = await openWorld();
    // Gravity never turns a body: damping is what changes the angular velocity over the step.
    const id = box(world, { ...MOVING, linearDamping: 0.5, angularDamping: 0.5 });
    await world.handle.advance(1, DT);
    expectKept(world, id);
  });

  it("keeps the velocity after an impulse", async () => {
    const world = await openWorld(0);
    const id = box(world, MOVING);
    // The step gives the body the inertia of its collider.
    await world.handle.advance(1, DT);
    expect(world.physics.applyImpulse(id, { x: 2, y: 3, z: 4 })).toBe(true);
    expect(world.physics.applyAngularImpulse(id, { x: 1, y: 2, z: 3 })).toBe(true);
    expectKept(world, id);
  });

  it("keeps the velocity after a ground collision", async () => {
    const world = await openWorld();
    const floor = world.handle.engine.createEntity();
    world.physics.createBody(floor, { kind: "fixed" });
    world.physics.addCollider(floor, { shape: { type: "box", halfX: 50, halfY: 0.5, halfZ: 50 } });
    const id = box(world, { initialPosition: { x: 0, y: 1.5, z: 0 }, ...MOVING });
    await world.handle.advance(30, DT);
    expect(world.contacts.count).toBeGreaterThan(0);
    expectKept(world, id);
  });

  it("60 frames of x leave the fall bit for bit", async () => {
    const world = await openWorld();
    const driven = box(world, { initialPosition: { x: 0, y: 100, z: 0 } });
    const free = box(world, { initialPosition: { x: 0, y: 100, z: 20 } });
    const fall = (id: EntityId) => {
      const state = world.physics.getBodyState(id);
      return [state?.position.y, state?.linearVelocity.y];
    };
    const drivenFall: unknown[] = [];
    const freeFall: unknown[] = [];
    for (let frame = 0; frame < 60; frame++) {
      world.physics.setLinearVelocity(driven, { x: 1 + (frame % 5) });
      await world.handle.advance(1, DT);
      drivenFall.push(fall(driven));
      freeFall.push(fall(free));
    }
    expect(drivenFall).toEqual(freeFall);
    expect(world.physics.getBodyState(driven)?.position.x).toBeGreaterThan(2);
    expect(world.contacts.count).toBe(0);
  });

  it("a non-finite linear axis disables the body", async () => {
    await nonFiniteDisables("linear");
  });

  it("a non-finite angular axis disables the body", async () => {
    await nonFiniteDisables("angular");
  });

  it("no body answers false, a dead entity throws", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const bare = engine.createEntity();
    const removed = box(world);
    world.physics.removeBody(removed);
    const dead = box(world);
    engine.destroyEntity(dead);
    for (const kind of KINDS) {
      const name = kind === "linear" ? "setLinearVelocity" : "setAngularVelocity";
      for (const velocity of [{ x: 7 }, {}]) {
        expect([set(world, kind, bare, velocity), set(world, kind, removed, velocity)]).toEqual([
          false,
          false,
        ]);
        expect(thrown(() => set(world, kind, dead, velocity))).toMatchObject({
          code: "PHYSICS3D:STALE_ENTITY",
          message: expect.stringContaining(`${name} rejected a stale entity.`),
        });
      }
    }
  });

  it("a fixed or kinematic body keeps velocity 0", async () => {
    const world = await openWorld();
    const zero = { x: 0, y: 0, z: 0 };
    for (const [kind, x] of [
      ["fixed", 0],
      ["kinematic", 10],
    ] as const) {
      const id = box(world, { kind, initialPosition: { x, y: 5, z: 0 } });
      for (const part of KINDS) {
        expect(set(world, part, id, { x: 7 })).toBe(true);
        expect(set(world, part, id, START[part])).toBe(true);
      }
      expect(read(world, id)).toEqual({ linear: zero, angular: zero });
      await world.handle.advance(1, DT);
      expect(world.physics.getBodyState(id)).toMatchObject({
        position: { x, y: 5, z: 0 },
        linearVelocity: zero,
        angularVelocity: zero,
      });
    }
  });

  it("a dormant body takes the axes and stays put", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const Sleeper = defineActor("partial-velocity-sleeper", Prefab, () => {});
    await engine.use(Sleeper._plugin);
    const id = addBox(
      world,
      engine.run(() => useActor(Sleeper).spawn()),
      {
        initialPosition: { x: 0, y: 5, z: 0 },
        ...MOVING,
      },
    );
    await world.handle.advance(1, DT);
    expect(setEntityDormant(engine, id, true)).toBe(true);
    const position = world.physics.getBodyState(id)?.position;
    for (const kind of KINDS) {
      const before = read(world, id)[kind];
      expect(set(world, kind, id, {})).toBe(true);
      expect(read(world, id)[kind]).toEqual(before);
      expect(set(world, kind, id, { x: 7 })).toBe(true);
      expect(read(world, id)[kind]).toEqual({ ...before, x: 7 });
      expect(before?.z).not.toBe(0);
    }
    const written = read(world, id);
    await world.handle.advance(5, DT);
    expect(world.physics.getBodyState(id)?.position).toEqual(position);
    expect(read(world, id)).toEqual(written);
  });

  it("a sleeping body wakes on a value, not on {}", async () => {
    const world = await openWorld(0);
    let column = 0;
    for (const kind of KINDS) {
      for (const axis of AXES) {
        column += 1;
        const id = box(world, { initialPosition: { x: 10 * column, y: 0, z: 0 } });
        world.physics.setBodySleeping(id, true);
        // A 0 is written but wakes nothing.
        for (const velocity of [{}, { [axis]: 0 }]) {
          expect(set(world, kind, id, velocity)).toBe(true);
          expect(world.physics.isBodySleeping(id)).toBe(true);
        }
        expect(set(world, kind, id, { [axis]: 7 })).toBe(true);
        expect(world.physics.isBodySleeping(id)).toBe(false);
        expect(read(world, id)[kind]).toEqual({ x: 0, y: 0, z: 0, [axis]: 7 });
      }
    }
  });
});
