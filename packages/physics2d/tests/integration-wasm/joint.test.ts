/** The 2D `useJoint`: each kind, its motor, where it is made and what it refuses. Real WASM. */
import { afterEach, describe, expect, it } from "vitest";

import { useActor, useEntityId } from "#gwen/actor";
import { castRay } from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";
import type { UseJointHandle, UseJointOpts } from "../../src/types/joints";
import { disposeWorlds } from "../support/build-world";
import { codeOf, HINGE, openJoints, useBall, WELD } from "../support/joint";
import type { Joints, Point } from "../support/joint";

afterEach(disposeWorlds);

const arm = (w: Joints, from: EntityId, to: EntityId) =>
  Math.hypot(w.x(to) - w.x(from), w.y(to) - w.y(from));
const angle = (w: Joints, from: EntityId, to: EntityId) =>
  Math.atan2(w.y(to) - w.y(from), w.x(to) - w.x(from));
async function trace(w: Joints, frames: number, read: () => number): Promise<number[]> {
  const seen: number[] = [];
  for (let frame = 0; frame < frames; frame += 1) {
    await w.advance(1);
    seen.push(read());
  }
  return seen;
}

async function pair(w: Joints, at: Point = [0, 0], reach = 2) {
  const a = await w.ball("still", at);
  const b = await w.ball("dynamic", [at[0] + reach, at[1]]);
  return { a, b };
}

type Rest<T> = T extends UseJointOpts ? Omit<T, "bodyA" | "bodyB"> : never;
async function joined(w: Joints, rest: Rest<UseJointOpts>, at?: Point, reach?: number) {
  const { a, b } = await pair(w, at, reach);
  return { a, b, joint: w.join({ ...rest, bodyA: a, bodyB: b }) };
}
const SLIDER = { type: "prismatic", axis: { x: 1, y: 0 } } as const;

describe("useJoint, 2D", () => {
  it("pendulum", async () => {
    const w = await openJoints();
    const pivot = await w.ball("still");
    const weight = await w.spawn(() => {
      const { id } = useBall("dynamic");
      w.useJoint({ ...HINGE, bodyA: pivot, bodyB: id });
    }, [2, 0]);
    const arms: number[] = [];
    const heights = await trace(w, 60, () => {
      arms.push(arm(w, pivot, weight));
      return w.y(weight);
    });
    expect(Math.min(...heights)).toBeLessThan(-1.5);
    expect(Math.max(...arms)).toBeLessThan(2.05);
    expect(Math.min(...arms)).toBeGreaterThan(1.95);
  });

  it("five kinds", async () => {
    const w = await openJoints(0);
    const turnOf = (id: EntityId) => w.pose(id).rotation;
    const left = await w.ball("dynamic", [0, -20]); // Fixed: both move as one.
    const right = await w.ball("dynamic", [2, -20]);
    w.join({ ...WELD, bodyA: left, bodyB: right });
    w.physics.setLinearVelocity(right, 0, 3);
    await w.advance(60);
    expect(w.y(left)).toBeGreaterThan(-19.5);
    expect(arm(w, left, right)).toBeCloseTo(2, 1);
    expect(Math.sin(angle(w, left, right) - turnOf(left))).toBeCloseTo(0, 1);
    expect(Math.sin(turnOf(right) - turnOf(left))).toBeCloseTo(0, 1);
    const turned = await joined(w, HINGE); // Revolute: it turns, the anchors stay together.
    w.physics.setLinearVelocity(turned.b, 8, 3);
    await w.advance(30);
    expect(angle(w, turned.a, turned.b)).toBeGreaterThan(0.5);
    expect(arm(w, turned.a, turned.b)).toBeCloseTo(2, 1);
    const slid = await joined(w, SLIDER, [0, 10], 0); // Prismatic: along the axis, no turn.
    w.physics.setLinearVelocity(slid.b, 3, 3);
    await w.advance(60);
    expect(w.x(slid.b)).toBeGreaterThan(2);
    expect(w.y(slid.b)).toBeCloseTo(10, 1);
    expect(turnOf(slid.b)).toBeCloseTo(0, 1);
    const roped = await joined(w, { type: "distance", maxLength: 3 }, [0, 20]);
    w.physics.setLinearVelocity(roped.b, -1, 0);
    await w.advance(30);
    expect(w.x(roped.b)).toBeLessThan(1.8);
    w.physics.setLinearVelocity(roped.b, 10, 0);
    const lengths = await trace(w, 60, () => arm(w, roped.a, roped.b));
    expect(Math.max(...lengths)).toBeLessThan(3.1);
    expect(Math.max(...lengths)).toBeGreaterThan(2.9);
    // Distance above: never beyond `maxLength`. Spring below: settles at `restLength`.
    const spring = { type: "spring", restLength: 2, stiffness: 40, damping: 6 } as const;
    const sprung = await joined(w, spring, [0, 30], 4);
    w.physics.setLinearVelocity(sprung.b, 0, 2);
    await w.advance(1);
    expect(arm(w, sprung.a, sprung.b)).toBeGreaterThan(3.5);
    await w.advance(30);
    expect(Math.abs(angle(w, sprung.a, sprung.b))).toBeGreaterThan(0.2);
    await w.advance(400);
    expect(Math.abs(arm(w, sprung.a, sprung.b) - 2)).toBeLessThan(0.15);
  });

  it("limits and defaults", async () => {
    const w = await openJoints();
    const swung = await joined(w, { ...HINGE, limits: [-0.5, 0] });
    await w.advance(120);
    expect(angle(w, swung.a, swung.b)).toBeCloseTo(-0.5, 1);
    w.physics.setLinearVelocity(swung.b, 0, 10);
    const up = await trace(w, 30, () => angle(w, swung.a, swung.b));
    expect(Math.max(...up)).toBeLessThan(0.05);
    const slid = await joined(w, { ...SLIDER, limits: [-1, 1] }, [20, 0], 0);
    for (const way of [1, -1]) {
      w.physics.setLinearVelocity(slid.b, 5 * way, 0);
      await w.advance(60);
      expect(w.x(slid.b) - 20).toBeCloseTo(way, 1);
    }
    const met = await joined(w, { type: "revolute" }, [40, 0]); // Anchors 0: the centres meet.
    await w.advance(60);
    expect(arm(w, met.a, met.b)).toBeCloseTo(0, 1);
    // No axis: `{ x: 0, y: 1 }`. A missing component is 0.
    const slide = async (at: number, axis?: { x?: number; y?: number }) => {
      const rest = axis === undefined ? {} : { axis };
      const { b } = await joined(w, { type: "prismatic", ...rest }, [at, 0], 0);
      w.physics.setLinearVelocity(b, 3, 0);
      await w.advance(30);
      return [w.x(b) - at, w.y(b)];
    };
    for (const [across, down] of [await slide(60), await slide(80, { y: 1 })]) {
      expect(across).toBeCloseTo(0, 1);
      expect(down).toBeLessThan(-1);
    }
    const [across, down] = await slide(100, { x: 1 });
    expect(across).toBeGreaterThan(1);
    expect(down).toBeCloseTo(0, 1);
  });

  it("motors", async () => {
    const w = await openJoints(0);
    const spun = await joined(w, HINGE);
    spun.joint.setMotorVelocity(1, 1000);
    const aimed = await joined(w, HINGE, [0, 10]);
    aimed.joint.setMotorPosition(1, 100, 100);
    const driven = await joined(w, SLIDER, [0, 20], 0);
    driven.joint.setMotorVelocity(2, 1000);
    const placed = await joined(w, SLIDER, [0, 30], 0);
    placed.joint.setMotorPosition(3, 100, 20);
    const pivot = await w.ball("still", [0, 40]); // Below: a motor set before the joint is made.
    const born = await w.spawn(() => {
      const { id } = useBall("dynamic");
      w.useJoint({ ...HINGE, bodyA: pivot, bodyB: id }).setMotorVelocity(1, 1000);
    }, [2, 40]);
    const roped = await joined(w, { type: "distance", maxLength: 3 }, [0, 50]); // No motor.
    const welded = await joined(w, WELD, [0, 60]);
    for (const { joint } of [roped, welded]) {
      joint.setMotorVelocity(5, 1000);
      joint.setMotorPosition(1, 100, 20);
    }
    await w.advance(60);
    expect(angle(w, spun.a, spun.b)).toBeCloseTo(1, 1);
    expect(w.x(driven.b)).toBeCloseTo(2, 0);
    expect(angle(w, pivot, born)).toBeCloseTo(1, 1);
    await w.advance(120);
    expect(angle(w, aimed.a, aimed.b)).toBeCloseTo(1, 1);
    expect(w.x(placed.b)).toBeCloseTo(3, 1);
    expect([w.x(roped.b), w.y(roped.b), w.x(welded.b), w.y(welded.b)]).toEqual([2, 50, 2, 60]);
    // Under gravity, a motor whose `maxForce` is under the weight does not lift it.
    const heavy = await openJoints();
    const weak = await joined(heavy, { type: "prismatic" }, [0, 0], 0);
    weak.joint.setMotorVelocity(2, 0.5);
    const strong = await joined(heavy, { type: "prismatic" }, [10, 0], 0);
    strong.joint.setMotorVelocity(2, 1000);
    await heavy.advance(60);
    expect(heavy.y(weak.b)).toBeLessThan(-1);
    expect(heavy.y(strong.b)).toBeGreaterThan(1);
  });

  it("factory call order", async () => {
    const w = await openJoints();
    const inFactory: number[][] = [];
    /** A weight hung by its own factory, `useJoint` first or last. */
    const hung = async (at: number, first: boolean) => {
      const pivot = await w.ball("still", [at, 0]);
      let handle: UseJointHandle | undefined;
      const weight = await w.spawn(() => {
        const self = useEntityId();
        const join = () => (handle = w.useJoint({ ...HINGE, bodyA: pivot, bodyB: self }));
        const before = first ? join() : undefined;
        useBall("dynamic");
        const made = before ?? join();
        inFactory.push([made.id, w.made.length]);
      }, [at + 2, 0]);
      return { weight, id: () => handle?.id };
    };
    const early = await hung(0, true);
    const late = await hung(10, false);
    expect(inFactory).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expect([early.id(), late.id()]).toEqual(w.made);
    await w.advance(30);
    expect(w.y(early.weight)).toBeLessThan(-0.5);
    expect(w.y(late.weight)).toBeCloseTo(w.y(early.weight), 4);
    expect(w.x(late.weight) - 10).toBeCloseTo(w.x(early.weight), 4);
    // The other body is of an actor still in its factory: a car that spawns its wheel.
    let car: EntityId | undefined;
    const Wheel = w.define(() => {
      const { id } = useBall("dynamic");
      if (car !== undefined) w.useJoint({ ...HINGE, bodyA: car, bodyB: id });
    }, "Wheel");
    await w.engine.use(Wheel._plugin);
    let wheel: EntityId | undefined;
    await w.spawn(() => {
      const wheels = useActor(Wheel);
      car = useBall("still").id;
      wheel = wheels.spawn({ at: [22, 0] });
    }, [20, 0]);
    if (car === undefined || wheel === undefined) throw new Error("no car or wheel");
    await w.advance(30);
    expect(w.y(wheel)).toBeLessThan(-0.5);
    expect(arm(w, car, wheel)).toBeCloseTo(2, 1);
  });

  it("outside, engines, memory", async () => {
    const w = await openJoints();
    const pivot = await w.ball("still");
    const pool = await w.pooled(w.define(() => void useBall("dynamic")));
    const weight = pool.acquire({ at: [2, 0] });
    const outside = w.join({ ...HINGE, bodyA: pivot, bodyB: weight });
    expect(outside.id).toBeGreaterThan(0);
    await w.advance(5);
    pool.release(weight);
    await w.advance(1);
    pool.acquire({ at: [2, 0] });
    await w.advance(40);
    expect([outside.id, w.alive()]).toEqual([0, []]); // Nothing remakes it.
    expect(w.y(weight)).toBeLessThan(-1);
    const [one, two] = [await openJoints(), await openJoints()];
    const [first, second] = [await joined(one, WELD), await joined(two, WELD)];
    first.joint.dispose();
    await one.advance(40);
    await two.advance(40);
    expect(one.y(first.b)).toBeLessThan(-1);
    expect(two.y(second.b)).toBeCloseTo(0, 1);
    const grown = await openJoints(0);
    const turning = await joined(grown, HINGE);
    turning.joint.setMotorVelocity(0.5, 1000);
    grown.memory.grow(1);
    turning.joint.setMotorVelocity(1, 1000);
    await grown.advance(60);
    expect(angle(grown, turning.a, turning.b)).toBeCloseTo(1, 1);
    // A getter that casts and grows the memory: the words of the joint stay its own.
    const cast = await openJoints(0);
    const got = await joined(cast, {
      type: "revolute",
      get anchorB() {
        castRay(cast.physics, { origin: { x: 90, y: 90 }, direction: { x: 1, y: 0 } });
        cast.memory.grow(1);
        return { x: -2 };
      },
    });
    cast.physics.setLinearVelocity(got.b, 0, 3);
    await cast.advance(30);
    expect(arm(cast, got.a, got.b)).toBeCloseTo(2, 1);
  });

  it("refusals", async () => {
    const w = await openJoints();
    const { a, b } = await pair(w);
    const dead = w.engine.createEntity();
    w.engine.destroyEntity(dead);
    const bare = w.engine.createEntity();
    const third = await w.ball("dynamic", [2, 10]);
    const joiner = await w.spawn(() => void w.useJoint({ ...HINGE, bodyA: a, bodyB: third }));
    expect(w.physics.hasBody(joiner)).toBe(false);
    const kept = w.alive();
    expect(kept).toHaveLength(1);
    const [stale, none] = ["PHYSICS2D:STALE_ENTITY", "PHYSICS2D:BODY_NOT_FOUND"];
    const invalid = "PHYSICS2D:INVALID_QUERY";
    const fixed = (bodyA: EntityId, bodyB: EntityId) =>
      codeOf(() => w.join({ type: "fixed", bodyA, bodyB }));
    expect([fixed(dead, b), fixed(a, dead), fixed(bare, dead)]).toEqual([stale, stale, stale]);
    expect([fixed(bare, b), fixed(a, bare), fixed(joiner, b)]).toEqual([none, none, none]);
    const both = { bodyA: a, bodyB: b };
    const refused: UseJointOpts[] = [
      { type: "fixed", bodyA: a, bodyB: a },
      { type: "fixed", ...both, anchorA: { x: Number.NaN } },
      { type: "revolute", ...both, limits: [1, -1] },
      { type: "prismatic", ...both, axis: {} },
      { type: "distance", ...both, maxLength: -1 },
      { type: "spring", ...both, restLength: 1, stiffness: -1, damping: 0 },
    ];
    expect(refused.map((options) => codeOf(() => w.join(options)))).toEqual(
      refused.map(() => invalid),
    );
    expect(w.alive()).toEqual(kept);
    const second = w.spawn(() => {
      w.useJoint({ ...HINGE, ...both });
      w.useJoint({ ...HINGE, bodyA: a, bodyB: bare });
    });
    await expect(second).rejects.toMatchObject({ code: none });
    const motor = w.spawn(() => void w.useJoint({ ...HINGE, ...both }).setMotorVelocity(1, -1));
    await expect(motor).rejects.toMatchObject({ code: invalid });
    expect(w.alive()).toEqual(kept);
    const bad = (handle: UseJointHandle) =>
      [
        () => handle.setMotorVelocity(Number.NaN, 10),
        () => handle.setMotorVelocity(2e7, 10),
        () => handle.setMotorVelocity(2, -1),
        () => handle.setMotorPosition(Number.POSITIVE_INFINITY, 1, 1),
        () => handle.setMotorPosition(1, -1, 1),
        () => handle.setMotorPosition(1, 1, -1),
      ].map(codeOf);
    const refusals = Array.from({ length: 6 }, () => invalid);
    const motors = await openJoints(0);
    const live = await joined(motors, HINGE);
    live.joint.setMotorVelocity(1, 1000);
    expect(bad(live.joint)).toEqual(refusals);
    const roped = await joined(motors, { type: "distance", maxLength: 3 }, [0, 10]);
    expect(bad(roped.joint)).toEqual(refusals);
    // A handle that remembers, live then between two lives: the previous motor comes back.
    const pivot = await motors.ball("still", [0, 20]);
    let remembering: UseJointHandle | undefined;
    const pool = await motors.pooled(
      motors.define(() => {
        const { id } = useBall("dynamic");
        remembering = motors.useJoint({ ...HINGE, bodyA: pivot, bodyB: id });
        remembering.setMotorVelocity(1, 1000);
      }),
    );
    const weight = pool.acquire({ at: [2, 20] });
    if (remembering === undefined) throw new Error("no joint");
    expect(bad(remembering)).toEqual(refusals);
    await motors.advance(60);
    expect(angle(motors, live.a, live.b)).toBeCloseTo(1, 1);
    expect(angle(motors, pivot, weight)).toBeCloseTo(1, 1);
    pool.release(weight);
    await motors.advance(1);
    expect(bad(remembering)).toEqual(refusals);
    pool.acquire({ at: [2, 20] });
    await motors.advance(60);
    expect(angle(motors, pivot, weight)).toBeCloseTo(1, 1);
  });
});
