/**
 * `useKinematicBody` declares the one body of the actor: a kinematic platform may have shapes.
 * Real WASM, real `defineActor` and `defineActorPool`, one world unit per metre, gravity -10.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { defineScene, onEnter } from "#gwen/scene";
import {
  createRealEngine,
  hotReplaceActor,
  startScenes,
  type RealEngineHandle,
} from "@gwenjs/core/testing";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { bodySeams } from "../../src/internal/body-owner";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type { KinematicBodyHandle } from "../../src/types/index";
import { thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "KinematicShapesMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_step" in engine;
}

type Options = Parameters<typeof useKinematicBody>[0];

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

/** `physicsHz` 0: a variable step, the one mode where a frame of dt 0 runs the frame hooks. */
async function openWorld(physicsHz = 60) {
  const warnings: string[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    logger: {
      minLevel: "warn",
      providers: [{ handle: (entry) => void warnings.push(entry.message) }],
    },
    ...(physicsHz > 0 && { physicsHz }),
  });
  const { engine } = handle;
  let installed = false;
  try {
    const gravity = { x: 0, y: -10 };
    await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
    opened.push(handle);
    installed = true;
  } finally {
    if (!installed) await handle.dispose();
  }
  const wasm = handle.bridge.engine();
  if (!isPhysics2d(wasm)) throw new Error("no 2D");
  const physics = engine.inject("physics2d");
  const build = counted(wasm.physics_build_bodies.bind(wasm));
  const old = counted(wasm.physics_add_rigid_body.bind(wasm));
  wasm.physics_build_bodies = build.call;
  wasm.physics_add_rigid_body = old.call;
  /** The calls of the build export and of the old body export, so far. */
  const calls = () => [build.seen.calls, old.seen.calls];
  const advance = (frames: number, dt = 1 / 60) => handle.advance(frames, dt);
  /** A dynamic ball of radius 0.5 made by the service. */
  const ball = (x: number, y: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true });
    physics.addBallCollider(id, 0.5);
    return id;
  };
  /** `[x, y, rotation]` to two decimals, or `null` without a body. */
  const at = (id: EntityId) => {
    const pose = physics.getPosition(id);
    if (pose === null) return null;
    return [pose.x, pose.y, pose.rotation].map((value) => Math.round(value * 100) / 100 + 0);
  };
  /** Where a ball dropped at `x` is after three seconds. The ball is then removed. */
  const drop = async (x: number, from = 6) => {
    const id = ball(x, from);
    await advance(180);
    const end = physics.getPosition(id)?.y ?? Number.NaN;
    engine.destroyEntity(id);
    return end;
  };
  const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
  const factory = (setup: () => void) => () => {
    setup();
    return {};
  };
  /** A `name` makes two definitions versions of one actor, for a hot swap. */
  const define = (setup: () => void, name?: string) =>
    name === undefined
      ? defineActor(prefab, factory(setup))
      : defineActor(name, prefab, factory(setup));
  /** A spawn of an actor whose factory is `setup`. */
  const spawner = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return () => engine.run(() => useActor(def).spawn());
  };
  const spawn = async (setup: () => void) => spawned(await spawner(setup));
  /** A pool of one actor. */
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
    /** A release then an acquire: a second life. */
    const again = async () => {
      await release();
      acquire();
    };
    return { id, release, acquire, again };
  };
  /** A `keepAlive` scene with one actor of `def`: `sleep` pushes over it, `wake` comes back. */
  const kept = async (def: ReturnType<typeof define>) => {
    await engine.use(def._plugin);
    const ids: EntityId[] = [];
    const Kept = defineScene(
      "Kept",
      () => {
        const actors = useActor(def);
        onEnter((_params, { fresh }) => {
          if (fresh) ids.push(actors.spawn());
        });
      },
      { keepAlive: true },
    );
    const Side = defineScene("Side", () => {});
    await startScenes(
      engine,
      (registry) => {
        registry.register(Kept);
        registry.register(Side);
      },
      "Kept",
    );
    await advance(1);
    const [id] = ids;
    if (id === undefined) throw new Error("the scene spawned no actor");
    const scenes = engine.inject("scenes");
    const sleep = () => engine.run(() => scenes.push("Side"));
    const wake = () => engine.run(() => scenes.back());
    return { id, sleep, wake };
  };
  return {
    ...{ engine, physics, warnings, calls, advance, ball, at, drop },
    ...{ define, spawner, spawn, pooled, kept },
  };
}

/** A round shape centred on the body, of radius 1. */
const round = () => void useSphereCollider({ radius: 1 });

/** The body handle a factory keeps. */
function holder() {
  let body: KinematicBodyHandle | undefined;
  const declare = (options?: Options) => (body = useKinematicBody(options));
  const held = () => {
    if (body === undefined) throw new Error("no body handle");
    return body;
  };
  return { declare, held };
}

/** Rest heights are read to 0.05 world units. */
const near = (value: number, expected: number) => expect(value).toBeCloseTo(expected, 1);

describe("the 2D kinematic body of the actor", () => {
  it("a ball rests on a shaped platform", async () => {
    const sphere = () => void useSphereCollider({ radius: 1, offsetX: -4 });
    const capsule = () => void useCapsuleCollider({ radius: 0.5, height: 4, offsetX: 4 });
    const body = () => void useKinematicBody();
    // The shapes, then where a ball of radius 0.5 rests: its x and its height.
    const left = [-4, 1.5] as const;
    const right = [4, 2.5] as const;
    const cases = [
      [[sphere], [left]],
      [[capsule], [right]],
      [
        [sphere, capsule],
        [left, right],
      ],
      [
        [capsule, sphere],
        [left, right],
      ],
    ] as const;
    for (const [shapes, rests] of cases) {
      for (const parts of [
        [body, ...shapes],
        [...shapes, body],
      ]) {
        const setup = () => {
          for (const part of parts) part();
        };
        const world = await openWorld();
        const id = await world.spawn(setup);
        expect(world.calls()).toEqual([1, 0]);
        expect(world.physics.getBodyKind(id)).toBe("kinematic");
        for (const [x, rest] of rests) near(await world.drop(x), rest);

        const reused = await openWorld();
        const actor = await reused.pooled(setup);
        expect(reused.calls()).toEqual([1, 0]);
        await actor.again();
        expect(reused.calls()).toEqual([2, 0]);
        expect(reused.physics.getBodyKind(actor.id)).toBe("kinematic");
        for (const [x, rest] of rests) near(await reused.drop(x), rest);
      }
    }
  });

  it("a rising platform carries", async () => {
    const world = await openWorld();
    const platform = holder();
    const id = await world.spawn(() => {
      platform.declare();
      round();
    });
    const rider = world.ball(0, 3);
    await world.advance(120);
    near(world.physics.getPosition(rider)?.y ?? Number.NaN, 1.5);
    platform.held().setVelocity(0, 1);
    await world.advance(120);
    near(world.physics.getPosition(id)?.y ?? Number.NaN, 2);
    expect(world.physics.getPosition(rider)?.y).toBeGreaterThan(3.3);
  });

  it("initialPosition wins", async () => {
    const initialPosition = { x: 5, y: 3 };
    for (const [options, angle] of [
      [{ initialPosition, initialRotation: 0.5 }, 0.5],
      [{ initialPosition }, 0],
    ] as const) {
      const world = await openWorld();
      const platform = holder();
      const actor = await world.pooled(() => {
        useTransform().rotateTo(0.7);
        platform.declare(options);
        round();
      });
      const placed = [5, 3, angle];
      await world.advance(2);
      expect(world.at(actor.id)).toEqual(placed);
      platform.held().moveTo(9, 9, 1);
      await world.advance(2);
      expect(world.at(actor.id)).toEqual([9, 9, 1]);
      platform.held().disable();
      platform.held().enable();
      await world.advance(2);
      expect(world.at(actor.id)).toEqual(placed);
      platform.held().moveTo(9, 9, 1);
      await world.advance(2);
      await actor.again();
      await world.advance(2);
      expect(world.at(actor.id)).toEqual(placed);
    }

    // A hot swap of a dormant actor: the wake of the scene builds, with no actor callback.
    if (__GWEN_DEV__) {
      const world = await openWorld();
      const version = (x: number, initialRotation: number) =>
        world.define(() => {
          useKinematicBody({ initialPosition: { x, y: 2 }, initialRotation });
          round();
        }, "Swapped");
      const [first, next] = [version(5, 0.5), version(7, 0.4)];
      const scene = await world.kept(first);
      await world.advance(2);
      await scene.sleep();
      await world.advance(1);
      await hotReplaceActor(first, next);
      expect(world.physics.hasBody(scene.id)).toBe(false);
      await scene.wake();
      await world.advance(2);
      expect(world.at(scene.id)).toEqual([7, 2, 0.4]);
    }
  });

  it("a lone initialRotation aims once", async () => {
    const world = await openWorld(0);
    const platform = holder();
    const actor = await world.pooled(() => {
      useTransform().setPosition(3, 4);
      platform.declare({ initialRotation: 1 });
      round();
    });
    // A frame of a paused game aims too. An aim left for later would undo the next `moveTo`.
    await world.advance(1, 0);
    platform.held().moveTo(3, 4, 2);
    await world.advance(3);
    expect(world.at(actor.id)).toEqual([3, 4, 2]);
    // Once per build: the body starts at its node, turned by the last life of the body, then aims.
    platform.held().disable();
    platform.held().enable();
    await world.advance(2);
    expect(world.at(actor.id)).toEqual([3, 4, 1]);
    platform.held().moveTo(3, 4, 2);
    await world.advance(3);
    expect(world.at(actor.id)).toEqual([3, 4, 2]);
    await actor.again();
    await world.advance(2);
    expect(world.at(actor.id)).toEqual([0, 0, 1]);

    // Neither option: the body keeps the pose of the transform.
    const bare = await openWorld();
    const plain = holder();
    const id = await bare.spawn(() => {
      useTransform().setPosition(3, 4);
      useTransform().rotateTo(0.7);
      plain.declare();
      round();
    });
    await bare.advance(3);
    expect(bare.at(id)).toEqual([3, 4, 0.7]);
    plain.held().disable();
    plain.held().enable();
    await bare.advance(3);
    expect(bare.at(id)).toEqual([3, 4, 0.7]);
  });

  it("an empty frame integrates nothing", async () => {
    const world = await openWorld(0);
    const platform = holder();
    const actor = await world.pooled(() => {
      platform.declare();
      round();
    });
    const body = platform.held();
    const speeds = () => [body.velocity, body.angularVelocity];
    expect(speeds()).toEqual([{ x: 0, y: 0 }, 0]);
    // An integration in an empty frame would aim at the present pose and drop the `moveTo`.
    for (const dt of [0, Number.NaN]) {
      body.moveTo(0, 0, 0);
      await world.advance(2);
      body.setVelocity(6, 0);
      body.setAngularVelocity(1);
      body.moveTo(10, 0, 0.5);
      await world.advance(1, dt);
      body.setVelocity(0, 0);
      body.setAngularVelocity(0);
      await world.advance(2);
      expect(world.at(actor.id)).toEqual([10, 0, 0.5]);
    }
    body.setVelocity(60, 0);
    body.setAngularVelocity(6);
    expect(speeds()).toEqual([{ x: 60, y: 0 }, 6]);
    // The aim of a frame lands at the next step: four frames leave three integrations.
    await world.advance(4);
    expect(world.at(actor.id)).toEqual([13, 0, 0.8]);
    await actor.again();
    expect(speeds()).toEqual([{ x: 0, y: 0 }, 0]);
    await world.advance(3);
    expect(world.at(actor.id)).toEqual([0, 0, 0]);
  });

  it("moveTo angle rules", async () => {
    for (const fixedRotation of [false, true]) {
      const world = await openWorld();
      const platform = holder();
      const id = await world.spawn(() => {
        platform.declare({ fixedRotation });
        round();
      });
      const body = platform.held();
      const turned = (angle: number) => (fixedRotation ? 0 : angle);
      body.moveTo(2, 0, 1.2);
      await world.advance(2);
      expect(world.at(id)).toEqual([2, 0, turned(1.2)]);
      body.moveTo(4, 0);
      await world.advance(2);
      expect(world.at(id)).toEqual([4, 0, 0]);
      body.setAngularVelocity(6);
      expect(body.angularVelocity).toBe(turned(6));
      await world.advance(2);
      body.setAngularVelocity(0);
      await world.advance(2);
      expect(world.at(id)).toEqual([4, 0, turned(0.2)]);
      body.moveTo(4, 0, 1);
      await world.advance(2);
      // At once, with no step, and the angle stays.
      body.teleport(7, 8);
      expect(world.at(id)).toEqual([7, 8, turned(1)]);
    }
  });

  it("an inactive handle does nothing", async () => {
    const world = await openWorld();
    const platform = holder();
    const actor = await world.pooled(() => {
      platform.declare();
      round();
    });
    const body = platform.held();
    const state = () => [body.active, world.physics.hasBody(actor.id), world.calls()[0]];
    body.setVelocity(6, 0);
    body.disable();
    body.moveTo(9, 9);
    body.teleport(9, 9);
    body.disable();
    // A frame with a velocity and no body aims nothing.
    await world.advance(2);
    expect(state()).toEqual([false, false, 1]);
    body.enable();
    body.enable();
    expect(state()).toEqual([true, true, 2]);
    await world.advance(2);
    await actor.release();
    // Released: the body is frozen where it was.
    const frozen = world.at(actor.id);
    body.moveTo(9, 9, 1);
    body.teleport(9, 9);
    body.disable();
    body.enable();
    expect(state()).toEqual([false, true, 2]);
    expect(world.at(actor.id)).toEqual(frozen);
    actor.acquire();
    expect(state()).toEqual([true, true, 3]);
  });

  it("a factory use builds", async () => {
    type Use = (body: KinematicBodyHandle, id: EntityId) => unknown;
    const placed = { initialPosition: { x: 5, y: 5 }, initialRotation: 1 };
    const uses: [use: Use, options: Options, pose: [number, number, number]][] = [
      [(body) => body.moveTo(9, 9, 0.5), undefined, [9, 9, 0.5]],
      [(body) => body.teleport(9, 9), undefined, [9, 9, 0]],
      [(body) => body.bodyId, undefined, [0, 0, 0]],
      // The aim of the service in the factory wins over the one of the build.
      [
        (_body, id) => usePhysics2D().setKinematicPositionWithAngle(id, 9, 9, 0.5),
        placed,
        [9, 9, 0.5],
      ],
    ];
    for (const [use, options, pose] of uses) {
      const world = await openWorld();
      let seen: number[] = [];
      const id = await world.spawn(() => {
        use(useKinematicBody(options), useEntityId());
        seen = world.calls();
        round();
      });
      expect(seen).toEqual([1, 0]);
      expect(world.calls()).toEqual([1, 0]);
      await world.advance(2);
      expect(world.at(id)).toEqual(pose);
      const [x, y] = pose;
      near(await world.drop(x, y + 6), y + 1.5);
    }

    // `bodyId` names the body that lives now.
    const world = await openWorld();
    const platform = holder();
    let first: number | undefined;
    const actor = await world.pooled(() => {
      first = platform.declare().bodyId;
      round();
    });
    const body = platform.held();
    const live = () => bodySeams.get(world.physics)?.st.handleBySlot.get(entityIndex(actor.id));
    expect(body.bodyId).toBe(live());
    expect(first).toBe(live());
    body.disable();
    // Takes the place the body left.
    world.ball(50, 0);
    body.enable();
    expect(body.bodyId).toBe(live());
    expect(body.bodyId).not.toBe(first);
    await actor.release();
    world.ball(60, 0);
    actor.acquire();
    expect(body.bodyId).toBe(live());
  });

  it("a service box shares the body", async () => {
    const world = await openWorld();
    const id = await world.spawn(() => {
      useKinematicBody();
      usePhysics2D().addBoxCollider(useEntityId(), 1, 1);
      useSphereCollider({ radius: 1, offsetX: -4 });
      useCapsuleCollider({ radius: 0.5, height: 4, offsetX: 4 });
    });
    expect(world.calls()).toEqual([1, 0]);
    expect(world.physics.getBodyKind(id)).toBe("kinematic");
    near(await world.drop(0), 1.5);
    near(await world.drop(-4), 1.5);
    near(await world.drop(4), 2.5);
  });

  it("a bare body warns", async () => {
    const world = await openWorld();
    const spawn = await world.spawner(() => void useKinematicBody());
    spawned(spawn);
    expect(world.calls()).toEqual([1, 0]);
    spawned(spawn);
    expect(world.calls()).toEqual([2, 0]);
    const bare = world.warnings.filter((m) => m.includes("PHYSICS2D:BODY_WITHOUT_COLLIDER"));
    expect(bare).toHaveLength(__GWEN_DEV__ ? 1 : 0);
  });

  it("a second body is refused", async () => {
    const world = await openWorld();
    const kinematic = () => void useKinematicBody();
    const refused = async (parts: readonly (() => void)[]) => {
      const spawn = await world.spawner(() => {
        for (const part of parts) part();
      });
      return thrown(spawn);
    };
    expect(await refused([kinematic, kinematic])).toMatchObject({
      code: "PHYSICS2D:BODY_ALREADY_EXISTS",
      message: expect.stringContaining("useKinematicBody() and useKinematicBody()"),
    });
    const others = [
      () => void useBoxCollider({ w: 1, h: 1 }),
      () => void useStaticBody(),
      () => void useDynamicBody(),
    ];
    for (const other of others) {
      for (const order of [
        [kinematic, other],
        [other, kinematic],
      ]) {
        expect(await refused(order)).toMatchObject({ code: "PHYSICS2D:BODY_ALREADY_EXISTS" });
      }
    }
  });

  it("onReset finds no body", async () => {
    const world = await openWorld();
    const platform = holder();
    let seen: unknown[] = [];
    const actor = await world.pooled(() => {
      round();
      const id = useEntityId();
      const body = platform.declare();
      onReset(() => {
        const before = world.at(id);
        body.moveTo(50, 60, 1);
        body.teleport(50, 60);
        body.disable();
        const builds = world.calls()[0];
        const handle = body.bodyId;
        seen = [body.active, typeof handle, world.calls()[0] === builds, world.at(id), before];
      });
    });
    await world.advance(2);
    await actor.again();
    const [active, type, unbuilt, after, before] = seen;
    expect([active, type, unbuilt]).toEqual([false, "number", true]);
    expect(after).toEqual(before);
    await world.advance(2);
    expect([platform.held().active, world.at(actor.id)]).toEqual([true, [0, 0, 0]]);
    expect(world.calls()).toEqual([2, 0]);
  });
});
