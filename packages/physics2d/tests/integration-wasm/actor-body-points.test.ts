/**
 * The polygon and the polyline colliders of the body of an actor, on the real WASM, through
 * `defineActor` and `useActorBody2D`, at one world unit per metre.
 */
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { useEntityId } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { defineCollisions } from "../../src/index";
import { useActorBody2D, type Body2D, type Collider2D } from "../../src/plugin/actor-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type * as Points from "../../src/plugin/points";
import type { ColliderOptions, CollisionContact } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const POINTS = new URL("../../src/plugin/points.ts", import.meta.url);
const Marker = defineComponent({
  name: "ActorPointsMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

let shapes: typeof Points;
afterEach(disposeWorlds);

type At = readonly [number, number];
/** `apart` touches neither `ball` nor itself, and `ball` does not touch itself. */
const Groups = defineCollisions({ ball: [], apart: [] });

/** A real physics2d world at one world unit per metre. Its contacts and warnings are kept. */
async function openWorld(gravityY = -10, maxEntities = 64) {
  expect(existsSync(POINTS), "the colliders over points").toBe(true);
  shapes = await import("../../src/plugin/points");
  const warnings: string[] = [];
  const { handle } = await openEngine(maxEntities, {
    minLevel: "warn",
    providers: [{ handle: (entry) => void warnings.push(entry.message) }],
  });
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
  /** The collider ids of `id` in its contacts with `other`, or with anything. */
  const idsOf = (id: EntityId, other?: EntityId) => [
    ...new Set(
      contacts.flatMap((c) => {
        if (c.entityA === id && (other ?? c.entityB) === c.entityB) return [c.aColliderId];
        return c.entityB === id && (other ?? c.entityA) === c.entityA ? [c.bColliderId] : [];
      }),
    ),
  ];
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  const pose = (id: EntityId) => physics.getPosition(id);
  const y = (id: EntityId) => pose(id)?.y ?? Number.NaN;
  const speed = (id: EntityId) => physics.getLinearVelocity(id)?.x ?? Number.NaN;
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = ([x, h]: At, vy = 0, options: ColliderOptions = {}) => {
    const id = engine.createEntity();
    const initialVelocity = { vx: 0, vy };
    physics.addRigidBody(id, "dynamic", x, h, { fixedRotation: true, initialVelocity });
    physics.addBallCollider(id, 0.5, options);
    return id;
  };
  /** A dynamic box of half size `half` made by the service, moving at `vx`. */
  const crate = ([x, h]: At, half: number, vx = 0, friction = 0.5) => {
    const id = engine.createEntity();
    const initialVelocity = { vx, vy: 0 };
    physics.addRigidBody(id, "dynamic", x, h, { fixedRotation: true, initialVelocity });
    physics.addBoxCollider(id, half, half, { friction });
    return id;
  };
  /** A wide fixed box, its top face at y = 0. */
  const floor = () => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", 0, -0.5);
    physics.addBoxCollider(id, 200, 0.5);
  };
  /** Where a ball dropped from `from` rests. The ball is then removed. */
  const drop = async (x = 0, from = 4) => {
    const id = ball([x, from]);
    await advance(90);
    const rest = Math.round(y(id) * 10) / 10;
    physics.removeBody(id);
    engine.destroyEntity(id);
    return rest;
  };
  const define = (setup: () => void) =>
    defineActor(Prefab, () => {
      setup();
      return {};
    });
  /** Spawns an actor whose factory is `setup`, its node at `at`. */
  const spawn = async (setup: () => void, at: At = [0, 0]) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [at[0], at[1]] }));
  };
  const pooled = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 4 });
    await engine.use(poolDef.plugin);
    return engine.run(() => useActorPool(poolDef));
  };
  return {
    ...{ engine, physics, warnings, idsOf, advance, pose, y, speed },
    ...{ ball, crate, floor, drop, spawn, pooled },
  };
}

/** The record of the actor being built. */
const record = () => useActorBody2D(usePhysics2D());

/** Declares the body of the actor. `late` builds it before its colliders. */
function body(late: boolean, options: Body2D = { kind: "fixed" }) {
  const own = record();
  own.declare(options, "useBody");
  if (late) own.build();
  return own;
}

/** A rectangle outline around the origin. */
const rect = (hw: number, hh: number) => [
  { x: -hw, y: -hh },
  { x: hw, y: -hh },
  { x: hw, y: hh },
  { x: -hw, y: hh },
];
/** The top edge of that rectangle. */
const top = (hw: number, hh: number) => [
  { x: -hw, y: hh },
  { x: hw, y: hh },
];

describe("2D polygon and polyline colliders on the body of the actor", () => {
  it("a ball rolls down a polygon slope, left and right", async () => {
    for (const side of [1, -1]) {
      const world = await openWorld();
      // From height 0 at x = -5 * side to height 4 at x = 5 * side.
      const points = [
        { x: -5, y: 0 },
        { x: 5, y: 0 },
        { x: 5 * side, y: 4 },
      ];
      await world.spawn(() => void record().add(shapes.polygonCollider({ points })));
      // On the middle of the slope, which is 2 high.
      const id = world.engine.createEntity();
      world.physics.addRigidBody(id, "dynamic", 0, 2.54);
      world.physics.addBallCollider(id, 0.5);
      await world.advance(60);
      const { x = 0, y = 0, rotation = 0 } = world.pose(id) ?? {};
      // Downhill, turning as it goes, and still its radius away from the slope.
      expect(x * side).toBeLessThan(-0.8);
      expect(rotation * side).toBeGreaterThan(1);
      expect((y - 0.4 * (x * side + 5)) / Math.hypot(1, 0.4)).toBeCloseTo(0.5, 1);
    }
  });

  it("a polyline of 100 points holds boxes over its joints and along it", async () => {
    // A shallow bowl: 99 segments, from x = -49.5 to x = 49.5.
    const points = Array.from({ length: 100 }, (_, i) => ({
      x: i - 49.5,
      y: -2 * Math.sin((Math.PI * i) / 99),
    }));
    const heightAt = (x: number) => {
      const i = Math.min(98, Math.max(0, Math.floor(x + 49.5)));
      const [from = 0, to = 0] = [points[i]?.y, points[i + 1]?.y];
      return from + (to - from) * (x + 49.5 - i);
    };

    const world = await openWorld(-10, 128);
    await world.spawn(() => void record().add(shapes.polylineCollider({ points })));
    const joints = points.slice(1, -1);
    const boxes = joints.map(({ x, y }) => world.crate([x, y + 1], 0.25));
    await world.advance(120);
    const off = boxes.filter((id, i) => {
      const { x = Number.NaN, y = Number.NaN } = world.pose(id) ?? {};
      const joint = joints[i];
      const gap = y - (joint?.y ?? Number.NaN);
      return !(Math.abs(x - (joint?.x ?? Number.NaN)) < 0.2 && gap > 0.2 && gap < 0.35);
    });
    expect([boxes.length, off]).toEqual([98, []]);

    const slide = await openWorld();
    await slide.spawn(() => void record().add(shapes.polylineCollider({ points, friction: 0 })));
    const runner = slide.crate([-47, heightAt(-47) + 0.3], 0.25, 3, 0);
    const gaps: number[] = [];
    for (let frame = 0; frame < 300; frame += 1) {
      await slide.advance(1);
      gaps.push(slide.y(runner) - heightAt(slide.pose(runner)?.x ?? 0));
    }
    // It stays on the line, and passes more than 15 of its joints.
    expect(gaps.filter((gap) => !(gap > 0.2 && gap < 0.35))).toEqual([]);
    expect(slide.pose(runner)?.x).toBeGreaterThan(-30);
  });

  it("each refusal of points names its rule, early and late", async () => {
    const nan = "a value is not finite";
    const large = "a value is larger than the accepted magnitude";
    const negative = "a value must not be negative";
    const few = "a polygon needs 3 points or more, a polyline 2 different ones";
    const line = "the points of a polygon must not all be on one line";
    const dent = "a polygon must be convex and turn once: no dent, no crossing";
    const a = { x: 0, y: 0 };
    const b = { x: 1, y: 0 };
    const c = { x: 0, y: 1 };
    const straight = [a, b, { x: 2, y: 0 }];
    const concave = [a, { x: 2, y: 0 }, { x: 0.5, y: 0.5 }, { x: 0, y: 2 }];

    const world = await openWorld();
    const { polygonCollider, polylineCollider } = shapes;
    const bad: [why: string, make: () => Collider2D][] = [];
    for (const make of [polygonCollider, polylineCollider]) {
      bad.push(
        [nan, () => make({ points: [a, b, { x: Number.NaN, y: 1 }] })],
        [nan, () => make({ points: [a, b, { x: 0, y: Number.POSITIVE_INFINITY }] })],
        [large, () => make({ points: [a, b, { x: 0, y: 1e7 + 1 }] })],
        [large, () => make({ points: [a, { x: -1e7 - 1, y: 0 }, c] })],
        [negative, () => make({ points: [a, b, c], density: -1 })],
      );
    }
    for (const points of [[], [a], [a, b]]) bad.push([few, () => polygonCollider({ points })]);
    bad.push([line, () => polygonCollider({ points: straight })]);
    bad.push([dent, () => polygonCollider({ points: concave })]);
    for (const points of [[], [a], [a, a, a]]) bad.push([few, () => polylineCollider({ points })]);
    const refusals = bad.map(([why]) => ({
      code: "PHYSICS2D:INVALID_BODY_RECORD",
      message: expect.stringContaining(`body record 0: ${why}`),
    }));

    const early: unknown[] = [];
    for (const [, make] of bad) {
      early.push(
        await world
          .spawn(() => void record().add(make()))
          .then(
            () => "built",
            (error: unknown) => error,
          ),
      );
    }
    expect(early).toMatchObject(refusals);

    let late: unknown[] = [];
    const ids: number[] = [];
    await world.spawn(() => {
      const own = body(true);
      late = bad.map(([, make]) => thrown(() => void own.add(make())));
      // Accepted: a repeated point, the points a polygon refuses, and the largest coordinate.
      const far = { offsetY: -1000 };
      for (const collider of [
        polylineCollider({ points: top(0.5, 0.5).flatMap((point) => [point, point]) }),
        polylineCollider({ points: [a, a, b], ...far }),
        polylineCollider({ points: straight, ...far }),
        polylineCollider({ points: concave, ...far }),
        polylineCollider({ points: [a, { x: -1e7, y: 0 }], ...far }),
        polygonCollider({ points: [a, { x: -1e7, y: 0 }, { x: 0, y: -1e7 }], ...far }),
      ]) {
        ids.push(own.add(collider).colliderId);
      }
    });
    expect(late).toMatchObject(refusals);
    // A refusal takes no id, and the engine still steps.
    expect(ids).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await world.drop()).toBe(1);
  });

  it("each common field acts on a polygon and a polyline", async () => {
    type More = Omit<Points.PointsOptions, "points">;
    type Make = (hw: number, more: More) => Collider2D;
    const kinds = (): [string, Make][] => [
      ["box", (hw, more) => ({ shape: "box", hw, hh: 0.5, ...more })],
      ["polygon", (hw, more) => shapes.polygonCollider({ points: rect(hw, 0.5), ...more })],
      ["polyline", (hw, more) => shapes.polylineCollider({ points: top(hw, 0.5), ...more })],
    ];
    /** One world: a static collider per field, 20 apart, at height 3 over a floor. */
    const run = async (make: Make, late: boolean) => {
      const world = await openWorld();
      world.floor();
      let at = 0;
      const place = async (hw: number, more: More, material?: Partial<More>) => {
        const x = (at += 20) - 100;
        const id = await world.spawn(() => {
          const own = body(late);
          const added = own.add(make(hw, more));
          if (material) added.setMaterial(material);
        }, [x, 3]);
        return { x, id };
      };
      // Where a ball ends: dropped on the collider, or thrown up from under it.
      const probes: EntityId[] = [];
      const probe = async (more: More, vy = 0, options: ColliderOptions = {}, dx = 0) => {
        const { x, id } = await place(0.5, more);
        probes.push(world.ball([x + dx, vy === 0 ? 8 : 1], vy, options));
        return id;
      };
      await probe({ offsetX: 3, offsetY: 1 }, 0, {}, 3);
      const sensor = await probe({ isSensor: true });
      await probe({ oneWay: true }, 12);
      await probe({}, 12);
      await probe({}, 0, { group: Groups.ball });
      await probe({ group: Groups.apart }, 0, { group: Groups.ball });
      await probe({ group: Groups.ball }, 0, { group: Groups.ball });
      // Restitution: the highest upward speed of a ball dropped on the collider.
      const bouncers = [];
      for (const [more, material] of [[{}], [{ restitution: 1 }], [{}, { restitution: 1 }]]) {
        const { x } = await place(0.5, more ?? {}, material);
        bouncers.push(world.ball([x, 8]));
      }
      // Friction: the speed of a box after half a second on the collider.
      const sliders = [];
      for (const [more, material] of [[{}], [{ friction: 0 }], [{}, { friction: 0 }]]) {
        const { x } = await place(5, more ?? {}, material);
        sliders.push(world.crate([x - 3, 4], 0.5, 5));
      }
      const up = bouncers.map(() => 0);
      let slid: number[] = [];
      for (let frame = 1; frame <= 150; frame += 1) {
        await world.advance(1);
        bouncers.forEach((id, i) => {
          up[i] = Math.max(up[i] ?? 0, world.physics.getLinearVelocity(id)?.y ?? 0);
        });
        if (frame === 30) slid = sliders.map((id) => Math.round(world.speed(id) * 10) / 10);
      }
      return {
        rests: probes.map((id) => Math.round(world.y(id) * 10) / 10),
        sensed: world.idsOf(sensor),
        bounced: up.map((speed) => speed > 3),
        slid,
      };
    };
    const expected = {
      rests: [5, 0.5, 4, 0.5, 4, 0.5, 0.5],
      sensed: [0],
      bounced: [false, true, true],
      slid: [2.5, 3.8, 3.8],
    };
    for (const [name, make] of kinds()) {
      for (const late of [false, true]) {
        expect(await run(make, late), `${name}, late ${late}`).toEqual(expected);
      }
    }

    // Density: the speed an impulse of 4 gives at once to a body whose colliders weigh.
    const pushed = async (colliders: () => Collider2D[], late: boolean) => {
      const world = await openWorld(0);
      let speed = Number.NaN;
      await world.spawn(() => {
        const id = useEntityId();
        const own = body(late, { kind: "dynamic", fixedRotation: true });
        for (const collider of colliders()) own.add(collider);
        own.build();
        world.physics.applyImpulse(id, 4, 0);
        speed = Math.round(world.speed(id) * 100) / 100;
      });
      return speed;
    };
    const unit = (): Collider2D => ({ shape: "box", hw: 0.5, hh: 0.5 });
    const line = (density: number) =>
      shapes.polylineCollider({ points: top(2, 2), density, offsetY: 5 });
    const cases: [speed: number, colliders: () => Collider2D[]][] = [
      [1, () => [{ shape: "box", hw: 1, hh: 0.5, density: 2 }]],
      [1, () => [shapes.polygonCollider({ points: rect(1, 0.5), density: 2 })]],
      // A triangle of area 2, in a box of area 4.
      [
        1,
        () => [
          shapes.polygonCollider({
            points: [
              { x: 0, y: 0 },
              { x: 2, y: 0 },
              { x: 0, y: 2 },
            ],
            density: 2,
          }),
        ],
      ],
      [2, () => [shapes.polygonCollider({ points: rect(1, 0.5) })]],
      [4, () => [unit(), line(0)]],
      [4, () => [unit(), line(1)]],
      [4, () => [unit(), line(1000)]],
      [0, () => [line(1000)]],
    ];
    for (const late of [false, true]) {
      const speeds: number[] = [];
      for (const [, colliders] of cases) speeds.push(await pushed(colliders, late));
      expect(speeds, `late ${late}`).toEqual(cases.map(([speed]) => speed));
    }
  });

  it("a collider over points keeps its own copy through each life", async () => {
    for (const kind of ["polygon", "polyline"] as const) {
      const world = await openWorld();
      const make = kind === "polygon" ? shapes.polygonCollider : shapes.polylineCollider;
      const points = kind === "polygon" ? rect(2, 0.5) : top(2, 0.5);
      const options = { points };
      const collider = make(options);
      // Changed after the call: a point, then the list.
      const spoil = () => {
        for (const point of points) point.y += 3;
        points.push({ x: 0, y: 9 });
      };
      spoil();
      let own: ReturnType<typeof record> | undefined;
      let handle: ReturnType<ReturnType<typeof record>["add"]> | undefined;
      const pool = await world.pooled(() => {
        own = record();
        handle = own.add(collider);
      });
      const id = pool.acquire();
      const rests: number[] = [];
      const see = async () => void rests.push(await world.drop());

      await see();
      if (handle) handle.enabled = false;
      await see();
      if (handle) handle.enabled = true;
      await see();
      own?.disable();
      await see();
      spoil();
      own?.enable();
      await see();
      pool.release(id);
      await see();
      pool.acquire();
      await see();
      handle?.remove();
      await see();
      own?.disable();
      own?.enable();
      await see();
      // A ball that nothing holds is far below.
      expect(
        rests.map((rest) => (rest < -5 ? "fell" : rest)),
        kind,
      ).toEqual([1, "fell", 1, "fell", 1, "fell", 1, "fell", "fell"]);
    }
  });

  it("a box, a polygon and a polyline of one actor report their ids", async () => {
    for (const late of [false, true]) {
      const world = await openWorld();
      const id = await world.spawn(() => {
        const own = body(late);
        own.add({ shape: "box", hw: 0.5, hh: 0.5, offsetX: -5 });
        own.add(shapes.polygonCollider({ points: rect(0.5, 0.5) }));
        own.add(shapes.polylineCollider({ points: top(0.5, 0.5), offsetX: 5 }));
      });
      const balls = [-5, 0, 5].map((x) => world.ball([x, 3]));
      await world.advance(90);
      expect(balls.map((ball) => world.idsOf(id, ball))).toEqual([[0], [1], [2]]);
    }
  });

  it.runIf(__GWEN_DEV__)("the size warning reads the box around a polygon", async () => {
    const world = await openWorld();
    const suspect = () => world.warnings.filter((m) => m.includes("SUSPECT_COLLIDER_SIZE"));
    const flat = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
    ];
    await world.spawn(() => {
      record().add(shapes.polylineCollider({ points: flat }));
      record().add(shapes.polygonCollider({ points: rect(0.5, 0.5) }));
    });
    expect(suspect()).toEqual([]);
    // Wide, and 0.01 high: the smaller side of the box around it is under 0.04.
    const sliver = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 0.01 },
    ];
    await world.spawn(() => void record().add(shapes.polygonCollider({ points: sliver })));
    expect(suspect()).toEqual([expect.stringContaining("A collider is 0.01 world units")]);
  });
});
