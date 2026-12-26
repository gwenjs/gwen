/**
 * A late collider, declared after the body of the actor is built, acts as an early one. Real WASM,
 * through the public body and collider composables, at one world unit per metre.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { defineCollisions, type PhysicsGroup } from "../../src/index";
import { useActorBody2D } from "../../src/plugin/actor-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { ColliderOptions } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const ENCODER = new URL("../../src/plugin/actor-body.ts", import.meta.url);
const Marker = defineComponent({
  name: "LateColliderMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** The colliders of the actor are `part`: they touch `ball`, and not `stray`. */
const Groups = defineCollisions({ part: ["ball"], ball: [], stray: [] });

afterEach(disposeWorlds);

type Point = readonly [number, number];
type Extra = {
  offsetX?: number;
  offsetY?: number;
  sensor?: boolean;
  restitution?: number;
  oneWay?: boolean;
  group?: PhysicsGroup;
};
type Add = (extra: Extra) => ReturnType<typeof useSphereCollider>;

/** A body nothing moves: a collider on it holds a ball in place. */
const HEAVY = { gravityScale: 0, mass: 1e6, fixedRotation: true };

async function openWorld() {
  const { handle, wasm } = await openEngine(64);
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  let built = 0;
  const real = wasm.physics_build_bodies.bind(wasm);
  wasm.physics_build_bodies = (words) => {
    built += 1;
    real(words);
  };
  /** The calls of the build export so far. */
  const builds = () => built;
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = ([x, y]: Point, vy = 0, options: ColliderOptions = {}) => {
    const id = engine.createEntity();
    const initialVelocity = { vx: 0, vy };
    physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true, initialVelocity });
    physics.addBallCollider(id, 0.5, options);
    return id;
  };
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  const spawn = async (setup: () => void, at: Point = [0, 0]) => {
    const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [at[0], at[1]] }));
  };
  return { physics, builds, advance, ball, y, spawn };
}

const tenth = (value: number) => Math.round(value * 10) / 10;
/** A ball that nothing held is far under the actor. */
const fell = (value: number) => value < -5;

/**
 * A solid collider at (3, 1) and a sensor at (-3, 0), both of the group `part`. `late` builds the
 * body before the two colliders.
 */
async function holding(add: Add, late: boolean, solid: Extra = {}) {
  const world = await openWorld();
  const costs: number[] = [];
  const ids: number[] = [];
  const entered: EntityId[] = [];
  await world.spawn(() => {
    const body = useDynamicBody(HEAVY);
    if (late) void body.bodyId;
    for (const extra of [
      { ...solid, offsetX: 3, offsetY: 1 },
      { offsetX: -3, sensor: true },
    ]) {
      const before = world.builds();
      const collider = add({ ...extra, group: Groups.part });
      ids.push(collider.colliderId);
      costs.push(world.builds() - before);
      // The callback names who entered the sensor.
      if (collider.isSensor) collider.onEnter((other) => void entered.push(other));
    }
  });
  const meets = { group: Groups.ball };
  const held = world.ball([3, 6], 0, meets);
  const passing = world.ball([-3, 4], 0, meets);
  // Neither is in a group the colliders touch.
  const others = [9, 12].map((y) => world.ball([3, y], 0, { group: Groups.stray }));
  let up = 0;
  for (let frame = 0; frame < 360; frame += 1) {
    await world.advance(1);
    up = Math.max(up, world.physics.getLinearVelocity(held)?.y ?? 0);
  }
  const seen = {
    ids,
    rest: tenth(world.y(held)),
    passed: [passing, ...others].map((id) => fell(world.y(id))),
    entered: entered.map((id) => id === passing),
    bounced: up > 3,
  };
  return { costs, seen };
}

/** The late colliders act as the early ones, and each costs one build call. */
async function expectAsEarly(add: Add, rest: number, solid: Extra = {}) {
  const early = await holding(add, false, solid);
  const late = await holding(add, true, solid);
  expect(late.seen).toEqual(early.seen);
  expect(late.seen).toEqual({
    ids: [0, 1],
    rest,
    passed: [true, true, true],
    entered: [true],
    bounced: (solid.restitution ?? 0) > 0,
  });
  expect([early.costs, late.costs]).toEqual([
    [0, 0],
    [1, 1],
  ]);
}

describe("2D late colliders on the body of the actor", () => {
  it("a late box holds and signals as an early one", async () => {
    await expectAsEarly((extra) => useBoxCollider({ w: 1, h: 1, ...extra }), 2);
  });

  it("a late capsule holds and signals as an early one", async () => {
    await expectAsEarly((extra) => useCapsuleCollider({ radius: 0.5, height: 4, ...extra }), 3.5);
  });

  it("a late ball holds and signals as an early one", async () => {
    const ball: Add = (extra) => useSphereCollider({ radius: 0.5, ...extra });
    await expectAsEarly(ball, 2);
    await expectAsEarly(ball, 2, { restitution: 1 });
  });

  it("a late one-way ball acts as an early one", async () => {
    /** Where a ball thrown up from under the collider ends, and what the collider cost. */
    const thrownUp = async (oneWay: boolean, late: boolean) => {
      const world = await openWorld();
      let cost = -1;
      await world.spawn(() => {
        const body = useDynamicBody(HEAVY);
        if (late) void body.bodyId;
        const before = world.builds();
        useSphereCollider({ radius: 0.5, oneWay });
        cost = world.builds() - before;
      }, [0, 3]);
      const probe = world.ball([0, 1], 12);
      await world.advance(150);
      return [tenth(world.y(probe)), cost];
    };
    // Through from below, then held from above.
    expect([await thrownUp(true, false), await thrownUp(true, true)]).toEqual([
      [4, 0],
      [4, 1],
    ]);
    const [solid = 0] = await thrownUp(false, true);
    expect(fell(solid)).toBe(true);
  });

  it("a late collider weighs as an early one", async () => {
    /** The speed an impulse of 4 gives at once, with no step, and what the collider cost. */
    const pushed = async (mass: number | undefined, add: () => void, late: boolean) => {
      const world = await openWorld();
      let seen: number[] = [];
      await world.spawn(() => {
        const body = useDynamicBody({ fixedRotation: true, ...(mass ? { mass } : {}) });
        if (late) void body.bodyId;
        const before = world.builds();
        add();
        const cost = world.builds() - before;
        body.applyImpulse(4, 0);
        seen = [tenth(body.velocity.x), cost];
      });
      return seen;
    };
    const box = () => void useBoxCollider({ w: 1, h: 1 });
    const dense = () =>
      void useActorBody2D(usePhysics2D()).add({ shape: "box", hw: 0.5, hh: 0.5, density: 2 });
    for (const [mass, add, speed] of [
      [2, box, 2],
      [2, dense, 2],
      [undefined, box, 4],
      [undefined, dense, 2],
    ] as const) {
      expect([await pushed(mass, add, false), await pushed(mass, add, true)]).toEqual([
        [speed, 0],
        [speed, 1],
      ]);
    }
  });

  it("a refused late collider is a bad body record and adds nothing", async () => {
    const nan = "a value is not finite";
    const negative = "a value must not be negative";
    const large = "a value is larger than the accepted magnitude";
    const at = { offsetX: 5 };
    const bad: [why: string, add: () => void][] = [
      [nan, () => useBoxCollider({ w: Number.NaN, h: 1, ...at })],
      [negative, () => useBoxCollider({ w: 1, h: -2, ...at })],
      [large, () => useBoxCollider({ w: 2 * (1e7 + 1), h: 1, ...at })],
      [nan, () => useSphereCollider({ radius: Number.NaN, ...at })],
      [negative, () => useSphereCollider({ radius: -1, ...at })],
      [large, () => useSphereCollider({ radius: 1e7 + 1, ...at })],
      [nan, () => useCapsuleCollider({ radius: 0.5, height: Number.NaN, ...at })],
      [negative, () => useCapsuleCollider({ radius: -1, height: 4, ...at })],
      [large, () => useCapsuleCollider({ radius: 1e7 + 1, height: 4, ...at })],
    ];
    const world = await openWorld();
    let errors: unknown[] = [];
    const ids: number[] = [];
    const id = await world.spawn(() => {
      const body = useDynamicBody(HEAVY);
      void body.bodyId;
      ids.push(useBoxCollider({ w: 1, h: 1 }).colliderId);
      errors = bad.map(([, add]) => thrown(add));
      // At the limit, far under the probes.
      ids.push(useBoxCollider({ w: 2e7, h: 1, offsetY: -1000 }).colliderId);
    });
    expect(errors).toMatchObject(
      bad.map(([why]) => ({
        code: "PHYSICS2D:INVALID_BODY_RECORD",
        message: expect.stringContaining(`body record 0: ${why}`),
      })),
    );
    expect(ids).toEqual([0, 1]);
    const probes = [world.ball([0, 4]), world.ball([5, 4])];
    await world.advance(150);
    const [held = 0, missed = 0] = probes.map(world.y);
    expect([tenth(held), fell(missed), world.physics.pointQuery(5, 0).includes(id)]).toEqual([
      1,
      true,
      false,
    ]);
  });

  it("the encoder names no collider export", () => {
    const source = readFileSync(ENCODER, "utf8");
    expect(source.match(/physics_add_(box|ball|capsule)_collider/g)).toBeNull();
  });
});
