/**
 * The six push calls with axes left out. Real WASM, no mock.
 * These tests pin what the calls do today.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { Physics3DAPI } from "../../src/types/api";
import type { Physics3DBodyOptions } from "../../src/types/bodies";
import { disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

/** `point` is read by `addForceAtPoint` only. */
type Push = (
  physics: Physics3DAPI,
  id: EntityId,
  vector: Partial<Vec3>,
  point: Partial<Vec3>,
) => unknown;

interface Call {
  readonly name: string;
  readonly answer: true | undefined;
  readonly push: Push;
}

const AT_POINT: Call = {
  name: "addForceAtPoint",
  answer: undefined,
  push: (physics, id, force, point) => physics.addForceAtPoint(id, force, point),
};

const CALLS: readonly Call[] = [
  { name: "applyImpulse", answer: true, push: (p, id, v) => p.applyImpulse(id, v) },
  { name: "applyAngularImpulse", answer: true, push: (p, id, v) => p.applyAngularImpulse(id, v) },
  { name: "applyTorque", answer: true, push: (p, id, v) => p.applyTorque(id, v) },
  { name: "addForce", answer: undefined, push: (p, id, v) => p.addForce(id, v) },
  { name: "addTorque", answer: undefined, push: (p, id, v) => p.addTorque(id, v) },
  AT_POINT,
];

const AXES = ["x", "y", "z"] as const;
/** Non-zero and different on each axis, so a lost or swapped axis shows. */
const FULL = { x: 7, y: 8, z: 9 };
const ZERO = { x: 0, y: 0, z: 0 };
/** One and two axes given. */
const PARTS: ReadonlyArray<Partial<Vec3>> = [
  { x: 7 },
  { y: 8 },
  { z: 9 },
  { x: 7, y: 8 },
  { x: 7, z: 9 },
  { y: 8, z: 9 },
];

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** Bodies sit on a row, off the origin on all axes. */
const place = (column: number): Vec3 => ({ x: 10 * column + 2, y: 3, z: 4 });

/** A world-space point off the centre of the body of `column`. */
function near(column: number): Vec3 {
  const { x, y, z } = place(column);
  return { x: x + 0.25, y: y + 0.5, z: z + 0.75 };
}

function box(world: World, column: number, options: Physics3DBodyOptions = {}): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { initialPosition: place(column), ...options });
  world.physics.addCollider(id, { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } });
  return id;
}

const state = (world: World, id: EntityId) => world.physics.getBodyState(id);

/** One step of each world. The first one gives the bodies the inertia of their collider. */
async function step(...worlds: World[]): Promise<void> {
  for (const world of worlds) await world.advance(1);
}

interface Shot {
  readonly vector: Partial<Vec3>;
  /** `near` the body when left out. */
  readonly point?: Partial<Vec3>;
}

interface Case {
  readonly call: Call;
  readonly given: Shot;
  /** The same push with every axis written. */
  readonly written: Shot;
}

/** Three worlds with the same bodies: pushed as `given`, pushed as `written`, never pushed. */
async function matchesTwins(cases: readonly Case[], moves: boolean): Promise<void> {
  const given = await openActorWorld(0);
  const written = await openActorWorld(0);
  const idle = await openActorWorld(0);
  const bodies = cases.map((entry, column) => ({
    ...entry,
    column,
    a: box(given, column),
    b: box(written, column),
    c: box(idle, column),
  }));
  await step(given, written, idle);

  for (const { call, column, a, b, given: one, written: two } of bodies) {
    const answers = [
      call.push(given.physics, a, one.vector, one.point ?? near(column)),
      call.push(written.physics, b, two.vector, two.point ?? near(column)),
    ];
    expect([call.name, one, answers]).toEqual([call.name, one, [call.answer, call.answer]]);
  }
  await step(given, written, idle);

  for (const { call, a, b, c, given: one } of bodies) {
    const label = [call.name, one];
    expect([label, state(given, a)]).toEqual([label, state(written, b)]);
    if (moves) expect([label, state(given, a)]).not.toEqual([label, state(idle, c)]);
    else expect([label, state(given, a)]).toEqual([label, state(idle, c)]);
  }
  await disposeActorWorlds();
}

/** `FULL` with `axis` set to `undefined`, which `Partial<Vec3>` refuses in a literal. */
function without(axis: (typeof AXES)[number]): Partial<Vec3> {
  const vector: Partial<Vec3> = { ...FULL };
  Object.assign(vector, { [axis]: undefined });
  return vector;
}

afterEach(disposeActorWorlds);

describe("a push given on one or two axes", () => {
  it("one or two axes push like zeros written on the rest", async () => {
    for (const call of CALLS) {
      await matchesTwins(
        PARTS.map((part) => ({
          call,
          given: { vector: part },
          written: { vector: { ...ZERO, ...part } },
        })),
        true,
      );
    }
  });

  it("a partial point is zero on the axes left out", async () => {
    await matchesTwins(
      [{}, ...PARTS].map((part) => ({
        call: AT_POINT,
        given: { vector: FULL, point: part },
        written: { vector: FULL, point: { ...ZERO, ...part } },
      })),
      true,
    );
  });

  it("an undefined axis is zero", async () => {
    const vectors = CALLS.flatMap((call) =>
      AXES.map((axis) => ({
        call,
        given: { vector: without(axis) },
        written: { vector: { ...FULL, [axis]: 0 } },
      })),
    );
    const points = AXES.map((axis) => ({
      call: AT_POINT,
      given: { vector: FULL, point: without(axis) },
      written: { vector: FULL, point: { ...FULL, [axis]: 0 } },
    }));
    await matchesTwins([...vectors, ...points], true);
  });

  it("an empty vector pushes nothing", async () => {
    await matchesTwins(
      CALLS.map((call) => ({ call, given: { vector: {} }, written: { vector: ZERO } })),
      false,
    );
  });

  it("a non-finite axis disables the pushed body only", async () => {
    const world = await openActorWorld(0);
    const twin = await openActorWorld(0);
    const moving = { initialLinearVelocity: { x: 1, y: 2, z: 3 } };
    const witness = box(world, -1, moving);
    const twinWitness = box(twin, -1, moving);
    const disabled: Array<{ entity: EntityId; reason: string }> = [];
    world.engine.hooks.hook("physics3d:body-disabled", ({ entity, reason }) => {
      disabled.push({ entity, reason });
    });
    const shots = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].flatMap(
      (value) =>
        AXES.flatMap((axis) => {
          const bad = { [axis]: value };
          const label = `${axis}=${value}`;
          return [
            ...CALLS.map((call) => ({ call, label, vector: bad, point: undefined })),
            { call: AT_POINT, label: `point ${label}`, vector: FULL, point: bad },
          ];
        }),
    );
    const bodies = shots.map((shot, column) => ({ ...shot, column, id: box(world, column) }));
    await step(world, twin);

    const expected: typeof disabled = [];
    for (const { call, label, vector, point, column, id } of bodies) {
      const name = `${call.name} ${label}`;
      const answer = call.push(world.physics, id, vector, point ?? near(column));
      expect([name, answer]).toEqual([name, call.answer]);
      await step(world, twin);
      expected.push({ entity: id, reason: "non-finite" });
      expect([name, disabled]).toEqual([name, expected]);
      expect([name, state(world, witness)]).toEqual([name, state(twin, twinWitness)]);
    }
  });

  it("a stale entity throws with the name of the call", async () => {
    const world = await openActorWorld(0);
    for (const call of CALLS) {
      const dead = box(world, 0);
      world.engine.destroyEntity(dead);
      expect(thrown(() => void call.push(world.physics, dead, { y: 1 }, near(0)))).toMatchObject({
        code: "PHYSICS3D:STALE_ENTITY",
        message: expect.stringContaining(`${call.name} rejected a stale entity.`),
      });
    }
  });

  it("100 bodies pushed by one function match their three-axis twins", async () => {
    const pushes = [
      { vector: { y: 60 }, written: { x: 0, y: 60, z: 0 } },
      { vector: { x: 1, z: 2 }, written: { x: 1, y: 0, z: 2 } },
    ];
    for (const call of CALLS) {
      const given = await openActorWorld(0);
      const written = await openActorWorld(0);
      const bodies = Array.from({ length: 100 }, (_, column) => ({
        column,
        a: box(given, column),
        b: box(written, column),
      }));
      await step(given, written);
      const before = bodies.map(({ b }) => state(written, b));

      for (const push of pushes) {
        for (const { column, a, b } of bodies) {
          call.push(given.physics, a, push.vector, near(column));
          call.push(written.physics, b, push.written, near(column));
        }
      }
      await step(given, written);

      const after = bodies.map(({ b }) => state(written, b));
      expect([call.name, after]).not.toEqual([call.name, before]);
      expect([call.name, bodies.map(({ a }) => state(given, a))]).toEqual([call.name, after]);
      await disposeActorWorlds();
    }
  });
});
