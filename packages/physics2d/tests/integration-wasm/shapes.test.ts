/**
 * The 2D box and the dynamic body are on the one body of the actor. Real WASM, real `defineActor`
 * and `defineActorPool`, one world unit per metre, gravity -10.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onEnable,
  onReset,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { onUpdate } from "#gwen/system";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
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
import type { DynamicBodyHandle } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "BoxShapesMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

afterEach(disposeWorlds);

type Point = readonly [number, number];
type Part = () => unknown;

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

/** `floor` puts a static floor made by the service, its top at y = 0, before the calls count. */
async function openWorld({ floor = false } = {}) {
  const warnings: string[] = [];
  const { handle, wasm } = await openEngine(64, {
    minLevel: "warn",
    providers: [{ handle: (entry) => void warnings.push(entry.message) }],
  });
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  if (floor) {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", 0, -0.5);
    physics.addBoxCollider(id, 40, 0.5);
  }
  const build = counted(wasm.physics_build_bodies.bind(wasm));
  const old = counted(wasm.physics_add_rigid_body.bind(wasm));
  wasm.physics_build_bodies = build.call;
  wasm.physics_add_rigid_body = old.call;
  /** The calls of the build export and of the old body export, so far. */
  const calls = () => [build.seen.calls, old.seen.calls];
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = ([x, y]: Point, { vx = 0, vy = 0, friction = 0.5 } = {}) => {
    const id = engine.createEntity();
    const initialVelocity = { vx, vy };
    physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true, initialVelocity });
    physics.addBallCollider(id, 0.5, { friction });
    return id;
  };
  const x = (id: EntityId) => physics.getPosition(id)?.x ?? Number.NaN;
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  /** Where a ball dropped at `at` is after `frames`. The ball is then removed. */
  const drop = async (at: number, { from = 6, vy = 0, frames = 180 } = {}) => {
    const id = ball([at, from], { vy });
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
  /** A spawn of an actor whose factory is `setup`. */
  const spawner = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return () => engine.run(() => useActor(def).spawn());
  };
  const spawn = async (setup: () => void) => spawned(await spawner(setup));
  /** A pool of one actor. `again` releases it and acquires it: a second life. */
  const pooled = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await engine.use(poolDef.plugin);
    const pool = engine.run(() => useActorPool(poolDef));
    const id = spawned(() => pool.acquire());
    const release = async () => {
      pool.release(id);
      await advance(2);
    };
    const acquire = () => expect(spawned(() => pool.acquire())).toBe(id);
    const again = async () => {
      await release();
      acquire();
    };
    return { id, release, acquire, again };
  };
  return {
    ...{ engine, physics, warnings, calls, advance, ball, x, y, drop },
    ...{ spawner, spawn, pooled },
  };
}

/** Rest places are read to 0.05 world units. */
const near = (value: number, expected: number, name?: string) =>
  expect(value, name).toBeCloseTo(expected, 1);
/** A ball that nothing held is far under the actor. */
const fell = (value: number) => expect(value).toBeLessThan(-5);
const all = (parts: readonly Part[]) => () => {
  for (const part of parts) part();
};
const code = "PHYSICS2D:BODY_WITHOUT_COLLIDER";

/** Puts the node at `at`, at the spawn and at each reuse. */
function placed(at: () => Point): void {
  const transform = useTransform();
  transform.setPosition(...at());
  onReset(() => transform.setPosition(...at()));
}

/** The body handle a factory keeps. */
function holder() {
  let body: DynamicBodyHandle | undefined;
  const declare = (options?: Parameters<typeof useDynamicBody>[0]) =>
    (body = useDynamicBody(options));
  const held = () => {
    if (body === undefined) throw new Error("no body handle");
    return body;
  };
  return { declare, held };
}

const box = () => useBoxCollider({ w: 2, h: 2 });

describe("2D box and dynamic body on the body of the actor", () => {
  it("each shape rests", async () => {
    // The shapes, where the actor rests on a floor, and where a ball rests on each top.
    const shapes: [name: string, parts: Part[], rest: number, tops: Point[]][] = [
      ["box", [box], 1, [[0, 2.5]]],
      ["sphere", [() => useSphereCollider({ radius: 1 })], 1, [[0, 2.5]]],
      ["capsule", [() => useCapsuleCollider({ radius: 0.5, height: 4 })], 2, [[0, 4.5]]],
      [
        "two boxes",
        [
          () => useBoxCollider({ w: 2, h: 2, offsetX: -4 }),
          () => useBoxCollider({ w: 2, h: 4, offsetX: 4 }),
        ],
        2,
        [
          [-4, 3.5],
          [4, 4.5],
        ],
      ],
    ];
    const bodies: [name: string, kind: string, part?: Part][] = [
      ["no body", "fixed"],
      ["static", "fixed", () => useStaticBody()],
      ["kinematic", "kinematic", () => useKinematicBody()],
      ["dynamic", "dynamic", () => useDynamicBody({ fixedRotation: true })],
    ];
    const cases = bodies.flatMap(([body, kind, part]) =>
      shapes.flatMap(([shape, parts, rest, tops]) => {
        const orders: [string, Part[]][] =
          part === undefined
            ? [["shape", parts]]
            : [
                ["body, shape", [part, ...parts]],
                ["shape, body", [...parts, part]],
              ];
        return orders.flatMap(([order, calls]) =>
          [false, true].map((reused) => {
            const name = `${body}, ${shape}, ${order}, ${reused ? "pooled" : "spawned"}`;
            return { name, kind, calls, rest, tops, reused };
          }),
        );
      }),
    );
    for (const { name, kind, calls, rest, tops, reused } of cases) {
      // A dynamic actor falls on the floor first. The others are put at the same height.
      const dynamic = kind === "dynamic";
      const setup = all([() => placed(() => [0, dynamic ? 3 : rest]), ...calls]);
      const world = await openWorld({ floor: true });
      let id: EntityId;
      if (reused) {
        const actor = await world.pooled(setup);
        await actor.again();
        id = actor.id;
      } else {
        id = await world.spawn(setup);
      }
      expect(world.calls(), name).toEqual([reused ? 2 : 1, 0]);
      expect(world.physics.getBodyKind(id), name).toBe(kind);
      if (dynamic) await world.advance(120);
      near(world.y(id), rest, name);
      for (const [x, top] of tops) {
        near(await world.drop(x, { from: top + 1, frames: 90 }), top, name);
      }
    }
  });

  it("other bodies hold", async () => {
    for (const body of [useStaticBody, useKinematicBody]) {
      for (const parts of [
        [() => body(), box],
        [box, () => body()],
      ]) {
        const world = await openWorld();
        await world.spawn(all(parts));
        near(await world.drop(0), 1.5);
      }
    }
    // With no body composable, one static body holds both boxes.
    const world = await openWorld();
    const id = await world.spawn(() => {
      useBoxCollider({ w: 2, h: 2, offsetX: -4 });
      useBoxCollider({ w: 2, h: 4, offsetX: 4 });
    });
    expect(world.calls()).toEqual([1, 0]);
    expect(world.physics.getBodyKind(id)).toBe("fixed");
    near(await world.drop(-4), 1.5);
    near(await world.drop(4), 2.5);
  });

  it("JSDoc example", async () => {
    const KartPrefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
    const input = { x: 0, y: 0 };
    const SPEED = 2;
    const KartActor = defineActor(KartPrefab, () => {
      const body = useKinematicBody({ fixedRotation: false });
      useBoxCollider({ w: 60, h: 30 });

      onUpdate(() => {
        body.setVelocity(input.x * SPEED, input.y * SPEED);
      });
    });
    const world = await openWorld();
    await world.engine.use(KartActor._plugin);
    const id = spawned(() => world.engine.run(() => useActor(KartActor).spawn()));
    near(await world.drop(0, { from: 20 }), 15.5);
    input.x = 1;
    await world.advance(61);
    near(world.x(id), 2);
  });

  it("sensor box", async () => {
    const world = await openWorld();
    const seen: string[] = [];
    let zone: { colliderId: number; isSensor: boolean } | undefined;
    await world.spawn(() => {
      useSphereCollider({ radius: 1, offsetX: -4 });
      zone = useBoxCollider({ w: 2, h: 2, sensor: true });
      onSensorEnter(zone.colliderId, () => void seen.push("enter"));
      onSensorExit(zone.colliderId, () => void seen.push("exit"));
    });
    fell(await world.drop(0, { from: 4 }));
    expect(seen).toEqual(["enter", "exit"]);
    expect([zone?.colliderId, zone?.isSensor]).toEqual([1, true]);
  });

  it("box surface", async () => {
    const open = async (more: { friction?: number; restitution?: number; oneWay?: boolean }) => {
      const world = await openWorld();
      await world.spawn(() => void useBoxCollider({ w: 40, h: 2, ...more }));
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
    near(await platform.drop(0, { from: -4, vy: 16, frames: 300 }), 1.5);
    // A ball with no friction of its own slides on the box.
    const slid = async (friction: number) => {
      const world = await open({ friction });
      const id = world.ball([0, 1.5], { vx: 4, friction: 0 });
      await world.advance(60);
      return world.x(id);
    };
    expect(await slid(2)).toBeLessThan(2);
    expect(await slid(0)).toBeGreaterThan(3);
  });

  it("shapeless body", async () => {
    const world = await openWorld({ floor: true });
    const body = holder();
    const id = await world.spawn(() => {
      placed(() => [0, 3]);
      body.declare();
    });
    body.held().setVelocity(0, -5);
    await world.advance(120);
    fell(world.y(id));
    const bare = world.warnings.filter((message) => message.includes(code));
    expect(bare).toHaveLength(__GWEN_DEV__ ? 1 : 0);
  });

  it("dynamic handle", async () => {
    const world = await openWorld();
    const body = holder();
    let spot: Point = [0, 0];
    const acquired: unknown[] = [];
    const actor = await world.pooled(() => {
      placed(() => spot);
      body.declare({ gravityScale: 0, fixedRotation: true }).setVelocity(0, 6);
      useSphereCollider({ radius: 1 });
      const id = useEntityId();
      onEnable(() => {
        body.held().setVelocity(3, 0);
        acquired.push(world.physics.getPosition(id));
      });
    });
    const handle = body.held();
    const { id } = actor;
    expect(world.calls()).toEqual([1, 0]);
    // No `onEnable` on the first life of a pool: the velocity of the factory is kept.
    expect(handle.velocity).toEqual({ x: 0, y: 6 });
    expect(handle.bodyId).toBe(bodySeams.get(world.physics)?.st.handleBySlot.get(entityIndex(id)));
    handle.setVelocity(0, 6);
    await world.advance(60);
    near(world.y(id), 6);
    expect(world.physics.pointQuery(0, 6)).toContain(id);
    handle.setVelocity(0, 0);
    handle.applyImpulse(Math.PI, 0);
    near(handle.velocity.x, 1);
    for (let frame = 0; frame < 60; frame += 1) {
      handle.applyForce(Math.PI, 0);
      await world.advance(1);
    }
    near(handle.velocity.x, 2);
    handle.teleport(10, 0);
    near(world.x(id), 10);

    const inactive = () => {
      handle.setVelocity(9, 9);
      handle.applyImpulse(9, 9);
      handle.applyForce(9, 9);
      handle.teleport(50, 50);
      expect(handle.active).toBe(false);
    };
    handle.disable();
    inactive();
    expect([world.physics.hasBody(id), handle.velocity]).toEqual([false, { x: 0, y: 0 }]);
    handle.enable();
    expect(handle.active).toBe(true);
    await world.advance(1);
    near(handle.velocity.x, 0);

    await actor.release();
    const frozen = world.physics.getPosition(id);
    inactive();
    await world.advance(2);
    expect(world.physics.getPosition(id)).toEqual(frozen);
    for (const next of [
      [5, 7],
      [8, 9],
    ] as const) {
      acquired.length = 0;
      spot = next;
      actor.acquire();
      expect(acquired).toEqual([{ x: next[0], y: next[1], rotation: 0 }]);
      await world.advance(60);
      near(world.x(id), next[0] + 3);
      await actor.release();
    }

    // A ball that falls on one end of the body turns it, and the body drifts with its speed.
    const run = async (damping: { linearDamping?: number; angularDamping?: number }) => {
      const world = await openWorld();
      const body = holder();
      const id = await world.spawn(() => {
        body.declare({ gravityScale: 0, ...damping });
        useBoxCollider({ w: 4, h: 1 });
      });
      body.held().setVelocity(3, 0);
      world.ball([1.5, 2], { vy: -5 });
      await world.advance(60);
      return [world.x(id), Math.abs(world.physics.getPosition(id)?.rotation ?? 0)] as const;
    };
    const [x, angle] = await run({});
    expect(x).toBeGreaterThan(2);
    expect(angle).toBeGreaterThan(0.2);
    expect((await run({ linearDamping: 20 }))[0]).toBeLessThan(1);
    expect((await run({ angularDamping: 100 }))[1]).toBeLessThan(0.1);
  });

  it("total mass", async () => {
    // A 2 x 2 box of density 1 weighs 4. A given mass replaces it.
    for (const [mass, speed] of [
      [2, 3],
      [undefined, 1.5],
    ] as const) {
      const world = await openWorld();
      const body = holder();
      await world.spawn(() => {
        body.declare({ gravityScale: 0, ...(mass !== undefined && { mass }) });
        box();
      });
      body.held().applyImpulse(6, 0);
      near(body.held().velocity.x, speed);
    }
  });

  it.runIf(__GWEN_DEV__)("a dynamic body warns only with no shape", async () => {
    // Dev only: production logs no such warning. A shape of the service ends it.
    const world = await openWorld();
    let shaped = true;
    const spawn = await world.spawner(() => {
      useDynamicBody();
      if (shaped) usePhysics2D().addBoxCollider(useEntityId(), 1, 1);
    });
    const bare = () => world.warnings.filter((message) => message.includes(code));
    spawned(spawn);
    expect(bare()).toEqual([]);
    shaped = false;
    spawned(spawn);
    expect(bare()).toHaveLength(1);
  });

  it("service balls", async () => {
    // The player of the platformer game: a box, then two balls of the service.
    const setup = () => {
      placed(() => [0, 3]);
      useDynamicBody({ fixedRotation: true, layer: 1, mask: 0xffff_ffff });
      useBoxCollider({ w: 1, h: 0.9, offsetY: -0.05 });
      const id = useEntityId();
      for (const offsetX of [-2, 2]) {
        usePhysics2D().addBallCollider(id, 0.5, { offsetX, offsetY: -1 });
      }
    };
    for (const pool of [false, true]) {
      const world = await openWorld({ floor: true });
      const actor = pool ? await world.pooled(setup) : undefined;
      const id = actor?.id ?? (await world.spawn(setup));
      /** The offsets whose shape holds a point, for the box and both balls. */
      const held = () =>
        [
          [0, 0],
          [-2, -1],
          [2, -1],
        ].filter(([dx = 0, dy = 0]) =>
          world.physics.pointQuery(world.x(id) + dx, world.y(id) + dy).includes(id),
        ).length;
      expect(world.calls()).toEqual([1, 0]);
      await world.advance(120);
      near(world.y(id), 1.5);
      expect(held()).toBe(3);
      expect(world.warnings.filter((message) => message.includes("PHYSICS2D"))).toEqual([]);
      if (actor === undefined) continue;
      await actor.again();
      expect(world.calls()).toEqual([2, 0]);
      await world.advance(120);
      near(world.y(id), 0.5);
      expect(held()).toBe(1);
    }
  });

  it("second body", async () => {
    const world = await openWorld();
    const bodies = [useStaticBody, useKinematicBody, useDynamicBody];
    for (const other of bodies) {
      for (const [first, second] of [
        [useDynamicBody, other],
        [other, useDynamicBody],
      ] as const) {
        const spawn = await world.spawner(() => {
          first();
          second();
        });
        expect(thrown(spawn)).toMatchObject({
          code: "PHYSICS2D:BODY_ALREADY_EXISTS",
          message: expect.stringContaining(`${first.name}() and ${second.name}()`),
        });
      }
    }
  });
});
