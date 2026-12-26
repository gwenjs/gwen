/**
 * One body and N colliders per actor, declared in any order, on the real WASM: small composables
 * written here on top of the record of physics-core and its 2D encoder.
 */
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId, useSelf } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { defineCollisions } from "../../src/index";
import type * as Encoder from "../../src/plugin/actor-body";
import type { Body2D, Collider2D } from "../../src/plugin/actor-body";
import * as layout from "../../src/plugin/body-record";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { BodyKind, ColliderOptions, CollisionContact } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const ENCODER = new URL("../../src/plugin/actor-body.ts", import.meta.url);
const Marker = defineComponent({
  name: "ActorBodyMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** `apart` touches neither `ball` nor itself, and `ball` does not touch itself. */
const Groups = defineCollisions({ ball: [], apart: [] });

let encoder: typeof Encoder;
afterEach(disposeWorlds);

type Point = readonly [number, number];

/** A real physics2d world at one world unit per metre. Its contacts are kept. */
async function openWorld(gravityY = -10, maxEntities = 64) {
  expect(existsSync(ENCODER), "the 2D encoder of the actor body").toBe(true);
  encoder = await import("../../src/plugin/actor-body");
  const { handle, wasm, memory } = await openEngine(maxEntities);
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => {
    contacts.push(...list);
  });
  /** The collider ids `id` showed in its contacts. */
  const idsOf = (id: EntityId) =>
    new Set(
      contacts.flatMap((c) =>
        c.entityA === id ? [c.aColliderId] : c.entityB === id ? [c.bColliderId] : [],
      ),
    );
  /** A wide fixed box, its top face at y = 0. */
  const floor = () => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", 0, -0.5);
    physics.addBoxCollider(id, 40, 0.5);
  };
  /** A ball of radius 0.5 made by the service, not by a record. */
  const ball = ([x, y]: Point, vy = 0, opts: ColliderOptions = {}) => {
    const id = engine.createEntity();
    const initialVelocity = { vx: 0, vy };
    physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true, initialVelocity });
    physics.addBallCollider(id, 0.5, opts);
    return id;
  };
  /** Spawns an actor whose factory is `setup`, its node at `at`. */
  const spawn = async (setup: () => void, at: Point = [0, 3]) => {
    const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [at[0], at[1]] }));
  };
  const pose = (id: EntityId) => physics.getPosition(id);
  const y = (id: EntityId) => pose(id)?.y ?? Number.NaN;
  const speed = (id: EntityId) => physics.getLinearVelocity(id);
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** The highest upward speed `id` reaches over `frames`. */
  const rebound = async (id: EntityId, frames: number) => {
    let up = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      await advance(1);
      up = Math.max(up, speed(id)?.y ?? 0);
    }
    return up;
  };
  return {
    ...{ engine, physics, wasm, memory, contacts, idsOf, floor, ball },
    ...{ spawn, pose, y, speed, advance, rebound },
  };
}

type World = Awaited<ReturnType<typeof openWorld>>;

/** A body composable: its handle builds the body at its first use. */
function useBody(kind: BodyKind, options: Omit<Body2D, "kind"> = {}) {
  const physics = usePhysics2D();
  const id = useEntityId();
  const record = encoder.useActorBody2D(physics);
  record.declare({ kind, ...options }, "useBody");
  const vx = () => physics.getLinearVelocity(id)?.x ?? Number.NaN;
  return {
    vx,
    impulse(x: number): number {
      record.build();
      physics.applyImpulse(id, x, 0);
      return vx();
    },
  };
}

/** A collider composable. */
const useShape = (collider: Collider2D) => encoder.useActorBody2D(usePhysics2D()).add(collider);

const box = (more: Omit<Collider2D, "shape" | "hw" | "hh" | "radius"> = {}): Collider2D => ({
  shape: "box",
  hw: 0.5,
  hh: 0.5,
  ...more,
});
const round = (radius: number): Collider2D => ({ shape: "ball", radius });

/** Keeps the arguments and the result of each call, around the real export. */
function watched<A extends unknown[], R>(real: (...args: A) => R) {
  const seen: { args: A; result: R }[] = [];
  const call = (...args: A): R => {
    const result = real(...args);
    seen.push({ args, result });
    return result;
  };
  return { seen, call };
}

/** The calls of the build export and of the old body export, from now on. */
function counted({ wasm }: World) {
  const build = watched(wasm.physics_build_bodies.bind(wasm));
  const old = watched(wasm.physics_add_rigid_body.bind(wasm));
  wasm.physics_build_bodies = build.call;
  wasm.physics_add_rigid_body = old.call;
  return { build: build.seen, old: old.seen };
}

const near = (values: readonly number[], expected: readonly number[]) =>
  expect(values.map((value) => Math.round(value * 10) / 10)).toEqual(expected);

describe("one actor, one body, any number of colliders", () => {
  it("any call order gives one body and one creation call", async () => {
    const shapes = {
      box: () => useShape(box()),
      ball: () => useShape({ shape: "ball", radius: 0.5, offsetX: 2 }),
      capsule: () => useShape({ shape: "capsule", radius: 0.5, halfHeight: 1, offsetX: -2 }),
    };
    const orders = [
      ["body", "box", "ball", "capsule"],
      ["box", "ball", "capsule", "body"],
      ["capsule", "body", "ball", "box"],
    ] as const;
    // The heights of the actor, then of a ball over the box, the ball and the capsule.
    const expected = {
      dynamic: [1.5, 2.5, 2.5, 3.5],
      fixed: [3, 4, 4, 5],
      kinematic: [3, 4, 4, 5],
    };
    for (const kind of ["dynamic", "fixed", "kinematic"] as const) {
      for (const order of orders) {
        const world = await openWorld();
        world.floor();
        const calls = counted(world);
        const id = await world.spawn(() => {
          for (const part of order) {
            if (part === "body") useBody(kind, { fixedRotation: true });
            else shapes[part]();
          }
        });
        expect([calls.build.length, calls.old.length]).toEqual([1, 0]);
        expect(world.physics.getBodyKind(id)).toBe(kind);
        const probes = [0, 2, -2].map((x) => world.ball([x, 8]));
        await world.advance(180);
        near([id, ...probes].map(world.y), expected[kind]);
      }
    }

    // 1,000 actors of the public composables: one build call each, and no other body call.
    const body = () => void useDynamicBody({ fixedRotation: true });
    const shape = () => void useBoxCollider({ w: 1, h: 1 });
    for (const [first, second] of [
      [body, shape],
      [shape, body],
    ] as const) {
      const world = await openWorld(-10, 1024);
      const calls = counted(world);
      const added = watched(world.wasm.physics_add_box_collider.bind(world.wasm));
      const removed = watched(world.wasm.physics_remove_rigid_body.bind(world.wasm));
      world.wasm.physics_add_box_collider = added.call;
      world.wasm.physics_remove_rigid_body = removed.call;
      const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
        first();
        second();
        return {};
      });
      await world.engine.use(def._plugin);
      const ids = Array.from({ length: 1000 }, (_, at) =>
        world.engine.run(() => useActor(def).spawn({ at: [at * 2, 3] })),
      );
      await world.advance(1);
      const counts = [calls.build, calls.old, added.seen, removed.seen].map((seen) => seen.length);
      expect(counts, `${first === body ? "body" : "shape"} first`).toEqual([1000, 0, 0, 0]);
      expect(ids.filter((id) => world.physics.getBodyKind(id) !== "dynamic")).toEqual([]);
    }
  });

  it("a shape declared before the body is held by one body", async () => {
    const world = await openWorld();
    world.floor();
    const calls = counted(world);
    const id = await world.spawn(() => {
      useShape(box());
      useBody("dynamic");
    });
    await world.advance(120);
    expect([calls.build.length, calls.old.length]).toEqual([1, 0]);
    near([world.y(id)], [0.5]);
  });

  it("a collider with no body composable makes a static body", async () => {
    const world = await openWorld();
    world.floor();
    const id = await world.spawn(() => void useShape(box()));
    const probe = world.ball([0, 8]);
    await world.advance(120);
    expect(world.physics.getBodyKind(id)).toBe("fixed");
    near([world.y(id), world.y(probe)], [3, 4]);
  });

  it("a body with no collider is allowed", async () => {
    const world = await openWorld();
    world.floor();
    const heavy = await world.spawn(() => void useBody("dynamic", { mass: 1 }), [0, 3]);
    const weightless = await world.spawn(() => void useBody("dynamic"), [5, 3]);
    await world.advance(120);
    expect(world.y(heavy)).toBeLessThan(-10);
    expect(world.y(weightless)).toBe(3);
    expect([world.idsOf(heavy).size, world.idsOf(weightless).size]).toEqual([0, 0]);
  });

  it("a body used in the factory is built at that point, and a later collider attaches to it", async () => {
    // Mass, a collider before the use, the speed after the first and the second impulse of 4.
    const cases = [
      { mass: 2, early: false, first: 2, second: 4 },
      { mass: 2, early: true, first: 2, second: 4 },
      { mass: 0, early: true, first: 4, second: 6 },
      { mass: undefined, early: false, first: 0, second: 4 },
    ];
    for (const { mass, early, first, second } of cases) {
      const world = await openWorld();
      // Entities with no body: from here, a raw body handle is not the slot.
      for (let spare = 0; spare < 3; spare += 1) world.engine.createEntity();
      world.floor();
      const calls = counted(world);
      const late = watched(world.wasm.physics_add_box_collider.bind(world.wasm));
      world.wasm.physics_add_box_collider = late.call;
      let speeds: number[] = [];
      const id = await world.spawn(() => {
        const body = useBody("dynamic", {
          fixedRotation: true,
          ...(mass === undefined ? {} : { mass }),
        });
        if (early) useShape(box());
        const before = body.impulse(4);
        useShape(box({ offsetY: -1 }));
        speeds = [before, body.vx(), body.impulse(4)];
      });
      near(speeds, [first, first, second]);
      expect([calls.build.length, calls.old.length]).toEqual([2, 0]);
      expect(late.seen).toEqual([]);
      await world.advance(120);
      near([world.y(id)], [1.5]);
      expect(world.idsOf(id)).toEqual(new Set([early ? 1 : 0]));
    }
  });

  it("records are kept apart", async () => {
    const one = await openWorld();
    const two = await openWorld();
    one.floor();
    two.floor();
    const tall: Collider2D = { shape: "box", hw: 0.5, hh: 2 };
    const inOne = await one.spawn(() => {
      useBody("dynamic");
      useShape(box());
    });
    const inTwo = await two.spawn(() => {
      useBody("dynamic");
      useShape(tall);
    });
    expect(inTwo).toBe(inOne);
    await one.advance(120);
    await two.advance(120);
    near([one.y(inOne), two.y(inTwo)], [0.5, 2]);
    expect([one.idsOf(inOne), two.idsOf(inTwo)]).toEqual([new Set([0]), new Set([0])]);

    two.engine.destroyEntity(inTwo);
    const next = await two.spawn(() => {
      useBody("dynamic");
      useShape(round(1));
    });
    expect([entityIndex(next), next === inTwo]).toEqual([entityIndex(inTwo), false]);
    await two.advance(120);
    near([two.y(next)], [1]);
    expect(two.idsOf(next)).toEqual(new Set([0]));
  });

  it("the handle acts, built or not", async () => {
    for (const built of [false, true]) {
      const world = await openWorld();
      world.floor();
      const handles: ReturnType<typeof useShape>[] = [];
      const act = () => {
        const [removed, off, bouncy, , back] = handles;
        removed?.remove();
        if (off) off.enabled = false;
        bouncy?.setMaterial({ restitution: 1 });
        if (back) back.enabled = false;
        if (back) back.enabled = true;
        // A removed collider: none of this does anything.
        if (removed) removed.enabled = true;
        removed?.setMaterial({ restitution: 1 });
        removed?.remove();
      };
      const id = await world.spawn(() => {
        for (const offsetX of [-8, -4, 0]) handles.push(useShape(box({ offsetX })));
        handles.push(useShape(box({ offsetX: 4, isSensor: true })));
        handles.push(useShape(box({ offsetX: 8 })));
        if (!built) act();
      });
      if (built) act();
      expect(handles.map((handle) => handle.enabled)).toEqual([false, false, true, true, true]);
      expect(handles.map((handle) => handle.isSensor)).toEqual([false, false, false, true, false]);
      const probes = [-8, -4, 4, 8].map((x) => world.ball([x, 8]));
      const bounced = world.ball([0, 8]);
      expect(await world.rebound(bounced, 90)).toBeGreaterThan(3);
      await world.advance(90);
      near(probes.map(world.y), [0.5, 0.5, 0.5, 4]);
      // The index of the call, kept after a remove.
      expect(world.idsOf(id)).toEqual(new Set([2, 3, 4]));
    }

    const world = await openWorld();
    world.floor();
    let old: ReturnType<typeof useShape> | undefined;
    const gone = await world.spawn(() => void (old = useShape(box())));
    world.engine.destroyEntity(gone);
    const next = await world.spawn(() => void useShape(box()));
    expect(entityIndex(next)).toBe(entityIndex(gone));
    const stale = thrown(() => {
      if (old) old.enabled = false;
      old?.setMaterial({ restitution: 1 });
      old?.remove();
    });
    expect([stale, old?.enabled, old?.isSensor]).toEqual([undefined, false, false]);
    const probe = world.ball([0, 8]);
    expect(await world.rebound(probe, 120)).toBeLessThan(0.5);
    near([world.y(probe)], [4]);
  });

  it("each option acts", async () => {
    // Body: the pose is the given one, else the one of the node.
    const still = await openWorld(0);
    const posed = await still.spawn(
      () => void useBody("dynamic", { pose: { x: 2, y: 5 } }),
      [7, 8],
    );
    const placed = await still.spawn(() => void useBody("dynamic"), [7, 8]);
    expect([still.pose(posed), still.pose(placed)]).toMatchObject([
      { x: 2, y: 5 },
      { x: 7, y: 8 },
    ]);
    // Mass and density: the speed after an impulse of 4.
    const speeds: number[] = [];
    await still.spawn(() => {
      const body = useBody("dynamic", { mass: 2 });
      useShape(box());
      speeds.push(body.impulse(4));
    }, [20, 0]);
    for (const collider of [box(), box({ density: 2 })]) {
      await still.spawn(() => {
        const body = useBody("dynamic", { mass: 0 });
        useShape(collider);
        speeds.push(body.impulse(4));
      }, [30 + speeds.length * 5, 0]);
    }
    near(speeds, [2, 4, 2]);

    // Velocity and linear damping, without gravity.
    const moving = { initialVelocity: { vx: 6, vy: 0 } };
    const free = await still.spawn(() => void useBody("dynamic", { ...moving, mass: 1 }), [0, 20]);
    const damped = await still.spawn(
      () => void useBody("dynamic", { ...moving, mass: 1, linearDamping: 1 }),
      [0, 30],
    );
    await still.advance(60);
    near([still.speed(free)?.x ?? 0, still.pose(free)?.x ?? 0], [6, 6]);
    expect(still.speed(damped)?.x).toBeLessThan(2.5);

    // Gravity scale.
    const falling = await openWorld();
    const pulled = await falling.spawn(() => void useBody("dynamic", { mass: 1 }), [0, 5]);
    const floating = await falling.spawn(
      () => void useBody("dynamic", { mass: 1, gravityScale: 0 }),
      [3, 5],
    );
    await falling.advance(30);
    expect(falling.y(pulled)).toBeLessThan(4);
    expect(falling.y(floating)).toBe(5);

    // Angular damping and fixed rotation: a box whose centre is past the edge of a ledge tips.
    const turns = async (options: Omit<Body2D, "kind">) => {
      const world = await openWorld();
      const ledge = world.engine.createEntity();
      world.physics.addRigidBody(ledge, "fixed", -5.3, 0);
      world.physics.addBoxCollider(ledge, 5, 0.5);
      const id = await world.spawn(() => {
        useBody("dynamic", options);
        useShape(box());
      }, [0, 1]);
      await world.advance(30);
      return Math.abs(world.pose(id)?.rotation ?? Number.NaN);
    };
    expect(await turns({})).toBeGreaterThan(0.7);
    expect(await turns({ angularDamping: 50 })).toBeLessThan(0.4);
    expect(await turns({ fixedRotation: true })).toBe(0);

    // CCD. Unset writes no value, so the world's global one applies (`ccd_word_vs_world`, in
    // build.rs). `physics_set_global_ccd_enabled` sets it, off here: only the word differs.
    const ccd = async (value: boolean | undefined) => {
      const world = await openWorld(0);
      const reserve = watched(world.wasm.physics_reserve_body_buffer.bind(world.wasm));
      world.wasm.physics_reserve_body_buffer = reserve.call;
      const fast = await world.spawn(() => {
        useBody("dynamic", {
          initialVelocity: { vx: 300, vy: 0 },
          ...(value === undefined ? {} : { ccdEnabled: value }),
        });
        useShape(round(0.1));
      }, [0, 0]);
      const address = reserve.seen[0]?.result ?? 0;
      const words = new Uint32Array(world.memory.buffer, address, layout.BODY_WORDS);
      const set = layout.BODY_FLAG_CCD_SET | layout.BODY_FLAG_CCD_ON;
      const written = (words[layout.BODY_FLAGS] ?? -1) & set;
      const wall = await world.spawn(() => {
        useBody("dynamic", { mass: 100, initialVelocity: { vx: -1, vy: 0 } });
        useShape({ shape: "box", hw: 0.05, hh: 2 });
      }, [7.5, 0]);
      await world.advance(4);
      return [written, (world.pose(fast)?.x ?? 0) < (world.pose(wall)?.x ?? 0)];
    };
    expect([await ccd(undefined), await ccd(false), await ccd(true)]).toEqual([
      [0, false],
      [layout.BODY_FLAG_CCD_SET, false],
      [layout.BODY_FLAG_CCD_SET | layout.BODY_FLAG_CCD_ON, true],
    ]);

    // Offset, sensor, one-way and groups: where a ball ends over a static collider.
    const probe = async (collider: Collider2D, x = 0, vy = 0, opts = {}, late = false) => {
      const world = await openWorld();
      world.floor();
      const id = await world.spawn(() => {
        // A use of the body builds it: the collider then joins a built body.
        if (late) useBody("fixed").impulse(0);
        useShape(collider);
      });
      const ball = world.ball([x, vy === 0 ? 8 : 1], vy, opts);
      await world.advance(150);
      return [world.y(ball), world.idsOf(id).size];
    };
    const ends = {
      offset: await probe(box({ offsetX: 3, offsetY: 1 }), 3),
      sensor: await probe(box({ isSensor: true })),
      oneWay: await probe(box({ oneWay: true }), 0, 12),
      twoWay: await probe(box(), 0, 12),
      noGroup: await probe(box(), 0, 0, { group: Groups.ball }),
      otherGroup: await probe(box({ group: Groups.apart }), 0, 0, { group: Groups.ball }),
      sameGroup: await probe(box({ group: Groups.ball }), 0, 0, { group: Groups.ball }),
    };
    near(
      Object.values(ends).map(([y]) => y ?? Number.NaN),
      [5, 0.5, 4, 0.5, 4, 0.5, 0.5],
    );
    expect(ends.sensor[1]).toBe(1);

    // Added after the build: a one-way ball, a solid one from below and from above, a capsule.
    const added = [
      await probe({ ...round(0.5), oneWay: true }, 0, 12, {}, true),
      await probe(round(0.5), 0, 12, {}, true),
      await probe(round(0.5), 0, 0, {}, true),
      await probe({ shape: "capsule", radius: 0.5, halfHeight: 1 }, 0, 0, {}, true),
    ];
    near(
      added.map(([y]) => y ?? Number.NaN),
      [4, 0.5, 4, 5],
    );

    // Friction: a box sliding on the floor. Restitution: a ball dropped on it.
    const slid = async (collider: Collider2D) => {
      const world = await openWorld();
      world.floor();
      const id = await world.spawn(() => {
        useBody("dynamic", { fixedRotation: true, initialVelocity: { vx: 5, vy: 0 } });
        useShape(collider);
      }, [0, 0.5]);
      await world.advance(30);
      return world.speed(id)?.x ?? Number.NaN;
    };
    near([await slid(box()), await slid(box({ friction: 0 }))], [2.5, 3.7]);
    const bounce = async (restitution: number | undefined) => {
      const world = await openWorld();
      world.floor();
      const id = await world.spawn(() => {
        useBody("dynamic");
        useShape(restitution === undefined ? round(0.5) : { ...round(0.5), restitution });
      });
      return world.rebound(id, 90);
    };
    expect(await bounce(undefined)).toBeLessThan(0.5);
    expect(await bounce(1)).toBeGreaterThan(3);
  });

  it("a refusal adds nothing", async () => {
    const world = await openWorld();
    world.floor();
    const refused = thrown(() => {
      const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
        useShape({ shape: "box", hw: Number.NaN, hh: 0.5 });
        return {};
      });
      void world.engine.use(def._plugin);
      world.engine.run(() => useActor(def).spawn());
    });
    await world.spawn(() => {}, [9, 9]);
    expect(refused).toMatchObject({
      code: "PHYSICS2D:INVALID_BODY_RECORD",
      message: expect.stringContaining("body record 0: a value is not finite"),
    });

    const nan = "a value is not finite";
    const negative = "a value must not be negative";
    const bad: [string, Collider2D][] = [
      [nan, { shape: "box", hw: Number.NaN, hh: 0.5 }],
      [nan, box({ friction: Number.NaN })],
      [negative, round(-1)],
      [negative, box({ density: -1 })],
      ["a value is larger than the accepted magnitude", round(2e7)],
      [nan, { shape: "capsule", radius: 0.5, halfHeight: Number.NaN }],
    ];
    let errors: unknown[] = [];
    const id = await world.spawn(() => {
      useBody("dynamic", { mass: 1 }).impulse(0);
      errors = bad.map(([, collider]) => thrown(() => void useShape(collider)));
      useShape(box());
    });
    expect(errors).toMatchObject(
      bad.map(([why]) => ({
        code: "PHYSICS2D:INVALID_BODY_RECORD",
        message: expect.stringContaining(`body record 0: ${why}`),
      })),
    );
    await world.advance(120);
    near([world.y(id)], [0.5]);

    // An actor that ends itself in its factory has no body.
    const calls = counted(world);
    let late: ReturnType<typeof useShape> | undefined;
    const ended = await world.spawn(() => {
      useSelf().release();
      late = useShape(box());
    });
    expect([calls.build.length, late?.enabled]).toEqual([0, false]);
    expect(world.engine.isAlive(ended)).toBe(false);
  });
});
