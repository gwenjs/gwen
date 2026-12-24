/**
 * `useSphereCollider` and `useCapsuleCollider` put their shape on the one body of the actor. Real
 * WASM, real `defineActor` and `defineActorPool`, at one world unit per metre unless said.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useEntityId,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { onSensorEnter, onSensorExit } from "../../src/composables/on-sensor";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { bodySeams } from "../../src/internal/body-owner";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { CollisionContact, Physics2DAPI } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "RoundShapesMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

afterEach(disposeWorlds);

type Point = readonly [number, number];
type Groups = { layer?: number; mask?: number; friction?: number };

/** The id `run` returns. A factory that throws fails here, on the error. */
function spawned(run: () => EntityId): EntityId {
  let id: EntityId | undefined;
  expect(thrown(() => (id = run()))).toBeUndefined();
  if (id === undefined) throw new Error("no actor");
  return id;
}

/** Keeps the number of calls of a WASM export, around the real one. */
function counted<A extends unknown[], R>(real: (...args: A) => R) {
  const seen = { calls: 0 };
  const call = (...args: A): R => {
    seen.calls += 1;
    return real(...args);
  };
  return { seen, call };
}

async function openWorld({ ppm = 1 } = {}) {
  const warnings: string[] = [];
  const { handle, wasm } = await openEngine(64, {
    minLevel: "warn",
    providers: [{ handle: (entry) => void warnings.push(entry.message) }],
  });
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: ppm, gravity }));
  const physics = engine.inject("physics2d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
  const build = counted(wasm.physics_build_bodies.bind(wasm));
  const old = counted(wasm.physics_add_rigid_body.bind(wasm));
  wasm.physics_build_bodies = build.call;
  wasm.physics_add_rigid_body = old.call;
  /** The calls of the build export and of the old body export, so far. */
  const calls = () => [build.seen.calls, old.seen.calls];
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = ([x, y]: Point, vy = 0, opts: Groups = {}) => {
    const id = engine.createEntity();
    const initialVelocity = { vx: 0, vy };
    physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true, initialVelocity });
    physics.addBallCollider(id, 0.5, opts);
    return id;
  };
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  /** Where a ball dropped at `x` is after `frames`. The ball is then removed. */
  const drop = async (x: number, { from = 6, vy = 0, frames = 180, opts = {} as Groups } = {}) => {
    const id = ball([x, from], vy, opts);
    await advance(frames);
    const end = y(id);
    engine.destroyEntity(id);
    return end;
  };
  const define = (setup: () => void) =>
    defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
  /** A spawn of an actor whose factory is `setup`, its node at `at`. */
  const spawner = async (setup: () => void, at: Point = [0, 0]) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return () => engine.run(() => useActor(def).spawn({ at: [at[0], at[1]] }));
  };
  const spawn = async (setup: () => void, at?: Point) => spawned(await spawner(setup, at));
  /** A pool of one actor. `again` releases it and acquires it: a second life. */
  const pooled = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));
    const id = spawned(() => pool.acquire());
    const again = async () => {
      pool.release(id);
      await advance(2);
      expect(spawned(() => pool.acquire())).toBe(id);
    };
    return { id, again };
  };
  return {
    ...{ engine, physics, warnings, contacts, calls, advance, ball, y, drop },
    ...{ spawner, spawn, pooled },
  };
}

/** Rest heights are read to 0.05 world units. */
const at = (value: number, expected: number) => expect(value).toBeCloseTo(expected, 1);
/** A ball that nothing held is far under the actor. */
const fell = (value: number) => expect(value).toBeLessThan(-5);

const leftSphere = () => useSphereCollider({ radius: 1, offsetX: -4 });
const rightCapsule = () => useCapsuleCollider({ radius: 0.5, height: 4, offsetX: 4 });

describe("2D round shapes on the body of the actor", () => {
  it("a lone shape is built", async () => {
    // A shape, and the height a ball of radius 0.5 rests at on it.
    const shapes = [
      [() => useSphereCollider({ radius: 1 }), 1.5],
      [() => useCapsuleCollider({ radius: 0.5, height: 4 }), 2.5],
    ] as const;
    for (const [shape, rest] of shapes) {
      const world = await openWorld();
      const id = await world.spawn(shape);
      expect(world.calls()).toEqual([1, 0]);
      expect(world.physics.getBodyKind(id)).toBe("fixed");
      at(await world.drop(0), rest);

      const reused = await openWorld();
      const actor = await reused.pooled(shape);
      expect(reused.calls()).toEqual([1, 0]);
      await actor.again();
      expect(reused.calls()).toEqual([2, 0]);
      at(await reused.drop(0), rest);
    }
  });

  it("shapes share a body", async () => {
    for (const order of [
      [leftSphere, rightCapsule],
      [rightCapsule, leftSphere],
    ]) {
      const world = await openWorld();
      const id = await world.spawn(() => {
        for (const shape of order) shape();
      });
      expect(world.calls()).toEqual([1, 0]);
      expect(world.physics.getBodyKind(id)).toBe("fixed");
      at(await world.drop(-4), 1.5);
      at(await world.drop(4), 2.5);
    }
    // An old composable makes its own body: a second one is refused, in either order.
    const world = await openWorld();
    const olds = [
      () => void useBoxCollider({ w: 1, h: 1 }),
      () => void useStaticBody(),
      () => void useDynamicBody(),
      () => void useKinematicBody(),
    ];
    for (const old of olds) {
      for (const shape of [leftSphere, rightCapsule]) {
        for (const order of [
          [old, shape],
          [shape, old],
        ]) {
          const spawn = await world.spawner(() => {
            for (const part of order) part();
          });
          expect(thrown(spawn)).toMatchObject({ code: "PHYSICS2D:BODY_ALREADY_EXISTS" });
        }
      }
    }
  });

  it("round ends", async () => {
    const world = await openWorld();
    const id = await world.spawn(() => void useCapsuleCollider({ radius: 1, height: 4 }));
    // Off the axis, on the top end of centre (0, 1): under the flat top of a box, at 2.5.
    at(await world.drop(0.6, { opts: { friction: 1 } }), 2.37);
    expect(world.physics.pointQuery(0, -1.9)).toContain(id);
    expect(world.physics.pointQuery(0.9, -1.9)).not.toContain(id);
  });

  it("total height", async () => {
    // Radius, total height, then the height a ball of radius 0.5 rests at.
    const cases = [
      [1, 6, 3.5],
      [1, 2, 1.5],
      [1, 1, 1.5],
      [1, 0, 1.5],
      // The player of the ticket: its bottom is at 16 under its centre.
      [8, 32, 16.5],
    ] as const;
    for (const [radius, height, rest] of cases) {
      const world = await openWorld();
      await world.spawn(() => void useCapsuleCollider({ radius, height }));
      at(await world.drop(0, { from: rest + 3 }), rest);
    }
  });

  it("sensors fire by id", async () => {
    const world = await openWorld();
    const seen: string[] = [];
    const ids: number[] = [];
    await world.spawn(() => {
      const zones = [
        ["sphere", useSphereCollider({ radius: 1, offsetX: -4, sensor: true })],
        ["capsule", useCapsuleCollider({ radius: 1, height: 4, offsetX: 4, sensor: true })],
      ] as const;
      for (const [name, { colliderId }] of zones) {
        ids.push(colliderId);
        onSensorEnter(colliderId, () => void seen.push(`${name} enter`));
        onSensorExit(colliderId, () => void seen.push(`${name} exit`));
      }
    });
    expect(new Set(ids).size).toBe(2);
    // One ball through each shape, one after the other: each id reports its own shape.
    await world.drop(-4, { from: 4, frames: 120 });
    expect(seen.splice(0)).toEqual(["sphere enter", "sphere exit"]);
    await world.drop(4, { from: 4, frames: 120 });
    expect(seen).toEqual(["capsule enter", "capsule exit"]);
  });

  it("sensors hold nothing", async () => {
    const shapes = [
      () => useSphereCollider({ radius: 1, sensor: true }),
      () => useCapsuleCollider({ radius: 1, height: 4, sensor: true }),
    ];
    for (const shape of shapes) {
      const world = await openWorld();
      const sensors: boolean[] = [];
      await world.spawn(() => void sensors.push(shape().isSensor));
      fell(await world.drop(0));
      expect(sensors).toEqual([true]);
    }
  });

  it("surface options act", async () => {
    type Surface = { friction?: number; restitution?: number; oneWay?: boolean };
    // A shape, its top, and the rest height of a ball at 0.6 of its axis.
    const shapes = [
      [(more: Surface) => useSphereCollider({ radius: 1, ...more }), 1, 1.37],
      [(more: Surface) => useCapsuleCollider({ radius: 1, height: 4, ...more }), 2, 2.37],
    ] as const;
    for (const [shape, top, slope] of shapes) {
      const open = async (more: Surface) => {
        const world = await openWorld();
        await world.spawn(() => void shape(more));
        return world;
      };
      const bouncy = await open({ restitution: 1 });
      const dropped = bouncy.ball([0, 6]);
      let up = 0;
      for (let frame = 0; frame < 90; frame += 1) {
        await bouncy.advance(1);
        up = Math.max(up, bouncy.physics.getLinearVelocity(dropped)?.y ?? 0);
      }
      expect(up).toBeGreaterThan(3);

      // From under it: through, then held on its top.
      const platform = await open({ oneWay: true });
      at(await platform.drop(0, { from: -4, vy: 16, frames: 300 }), top + 0.5);

      // A ball with no friction of its own, on the slope of the round top.
      const opts = { friction: 0 };
      const rough = await open({ friction: 2 });
      at(await rough.drop(0.6, { opts }), slope);
      const smooth = await open({ friction: 0 });
      fell(await smooth.drop(0.6, { opts }));
    }
  });

  it("filters act", async () => {
    const world = await openWorld();
    await world.spawn(() => {
      useSphereCollider({ radius: 1, offsetX: -4, offsetY: 1, layer: 4 });
      useCapsuleCollider({ radius: 1, height: 4, offsetX: 4, offsetY: -1, mask: 4 });
    });
    // The sphere is on layer 4, which this ball does not meet. The capsule meets layer 4 only.
    fell(await world.drop(-4, { opts: { mask: 2 } }));
    fell(await world.drop(4, { opts: { layer: 2 } }));
    // Solid by default, at its offset.
    at(await world.drop(-4), 2.5);
    at(await world.drop(4), 1.5);
  });

  it("a service call builds", async () => {
    const service = (world: { physics: Physics2DAPI }) => {
      const id = useEntityId();
      world.physics.addBoxCollider(id, 1, 1);
    };
    const world = await openWorld();
    const actor = await world.pooled(() => {
      leftSphere();
      service({ physics: usePhysics2D() });
      rightCapsule();
    });
    expect(world.calls()).toEqual([1, 0]);
    at(await world.drop(-4), 1.5);
    at(await world.drop(0), 1.5);
    at(await world.drop(4), 2.5);
    await actor.again();
    // The service box is not part of the actor: a reuse loses it.
    at(await world.drop(-4), 1.5);
    fell(await world.drop(0));
    at(await world.drop(4), 2.5);

    type Call = (physics: Physics2DAPI, id: EntityId) => unknown;
    const code = (run: () => unknown) => {
      const error = thrown(run);
      return error instanceof Error && "code" in error ? error.code : error;
    };
    const calls: [name: string, call: Call, result: unknown][] = [
      ["hasBody", (p, id) => p.hasBody(id), true],
      ["getBodyKind", (p, id) => p.getBodyKind(id), "fixed"],
      ["getPosition", (p, id) => p.getPosition(id), { x: 2, y: 3, rotation: 0 }],
      ["getLinearVelocity", (p, id) => p.getLinearVelocity(id), { x: 0, y: 0 }],
      [
        "updateSensorState",
        (p, id) => {
          p.updateSensorState(id, 7, true);
          return p.getSensorState(id, 7).isActive;
        },
        true,
      ],
      ["getSensorState", (p, id) => p.getSensorState(id, 7), { contactCount: 0, isActive: false }],
      ["addBoxCollider", (p, id) => code(() => p.addBoxCollider(id, 1, 1)), undefined],
      ["addBallCollider", (p, id) => code(() => p.addBallCollider(id, 1)), undefined],
      [
        "addRigidBody",
        (p, id) => code(() => p.addRigidBody(id, "fixed")),
        "PHYSICS2D:BODY_ALREADY_EXISTS",
      ],
      [
        "teleportBody",
        (p, id) => {
          p.teleportBody(id, 2, 3);
          return p.getPosition(id)?.x;
        },
        2,
      ],
      ["applyImpulse", (p, id) => code(() => p.applyImpulse(id, 1, 0)), undefined],
      ["setLinearVelocity", (p, id) => code(() => p.setLinearVelocity(id, 1, 0)), undefined],
      ["setLinearDamping", (p, id) => code(() => p.setLinearDamping(id, 1)), undefined],
      [
        "setKinematicPosition",
        (p, id) => code(() => p.setKinematicPosition(id, 0, 0)),
        "PHYSICS2D:BODY_NOT_KINEMATIC",
      ],
      [
        "setKinematicPositionWithAngle",
        (p, id) => code(() => p.setKinematicPositionWithAngle(id, 0, 0, 1)),
        "PHYSICS2D:BODY_NOT_KINEMATIC",
      ],
    ];
    for (const [name, call, result] of calls) {
      const one = await openWorld();
      let seen: unknown[] = [];
      await one.spawn(() => {
        leftSphere();
        const out = call(usePhysics2D(), useEntityId());
        seen = [name, out, one.calls()[0]];
        rightCapsule();
      }, [2, 3]);
      // Built at the call, and the later shape is on that body.
      expect(seen).toEqual([name, result, 1]);
      expect(one.calls()[0]).toBe(1);
      at(await one.drop(6, { from: 9 }), 5.5);
    }
  });

  it("removeBody then shapes", async () => {
    const world = await openWorld();
    let later: number | undefined;
    const actor = await world.pooled(() => {
      leftSphere();
      usePhysics2D().removeBody(useEntityId());
      later = rightCapsule().colliderId;
    });
    expect(world.physics.hasBody(actor.id)).toBe(true);
    fell(await world.drop(-4));
    at(await world.drop(4), 2.5);
    const probe = world.ball([4, 4]);
    await world.advance(90);
    const met = world.contacts.filter((c) => c.entityA === actor.id && c.entityB === probe);
    const metBack = world.contacts.filter((c) => c.entityB === actor.id && c.entityA === probe);
    expect([...met.map((c) => c.aColliderId), ...metBack.map((c) => c.bColliderId)]).toContain(
      later,
    );
    world.engine.destroyEntity(probe);
    await actor.again();
    at(await world.drop(-4), 1.5);
    at(await world.drop(4), 2.5);

    const bare = await openWorld();
    const alone = await bare.pooled(() => {
      leftSphere();
      usePhysics2D().removeBody(useEntityId());
    });
    expect(bare.physics.hasBody(alone.id)).toBe(false);
    fell(await bare.drop(-4));
    await alone.again();
    at(await bare.drop(-4), 1.5);
  });

  it("failed factory", async () => {
    // With no service call, then with one, which builds the body before the throw.
    for (const used of [false, true]) {
      const world = await openWorld();
      const boom = new Error("boom");
      let id: EntityId | undefined;
      const spawn = await world.spawner(() => {
        id = useEntityId();
        leftSphere();
        rightCapsule();
        if (used) usePhysics2D().hasBody(id);
        throw boom;
      });
      expect(thrown(spawn)).toBe(boom);
      if (id === undefined) throw new Error("no actor");
      const gone = id;
      expect(world.physics.hasBody(gone)).toBe(false);
      expect(thrown(() => world.physics.getPosition(gone))).toMatchObject({
        code: "PHYSICS2D:STALE_ENTITY",
      });
      expect(bodySeams.get(world.physics)?.st.pending.size).toBe(0);
      fell(await world.drop(-4));
      fell(await world.drop(4));
    }
  });

  it("warns once", async () => {
    // Under 0.04 m at pixelsPerMeter 50, which is 2 world units, across the shape.
    const sphere = () => useSphereCollider({ radius: 0.5 });
    const capsule = () => useCapsuleCollider({ radius: 0.5, height: 10 });
    // A call on the entity builds the body: the next shape is added to a built one.
    const big = () => void useSphereCollider({ radius: 4 });
    const call = () => void usePhysics2D().hasBody(useEntityId());
    for (const pair of [
      [sphere, capsule],
      [capsule, capsule],
      [sphere, sphere],
      [big, call, capsule],
    ]) {
      const world = await openWorld({ ppm: 50 });
      const setup = () => {
        for (const shape of pair) shape();
      };
      await world.spawn(setup);
      await world.spawn(setup);
      const suspect = world.warnings.filter((m) => m.includes("PHYSICS2D:SUSPECT_COLLIDER_SIZE"));
      expect(suspect).toHaveLength(__GWEN_DEV__ ? 1 : 0);
    }
  });
});
