/**
 * `useStaticBody` declares the one body of the actor, and has no shape of its own.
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
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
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
import type { StaticBodyHandle } from "../../src/types/index";
import { thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "StaticBodyMarker",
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

type Options = Parameters<typeof useStaticBody>[0];
type Filter = NonNullable<Options>;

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

async function openWorld() {
  const warnings: string[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    physicsHz: 60,
    logger: {
      minLevel: "warn",
      providers: [{ handle: (entry) => void warnings.push(entry.message) }],
    },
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
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** `[x, y]` to two decimals, or `null` without a body. */
  const at = (id: EntityId) => {
    const pose = physics.getPosition(id);
    return pose && [pose.x, pose.y].map((value) => Math.round(value * 100) / 100 + 0);
  };
  /**
   * Where a ball of radius 0.5, dropped at `x`, is after three seconds. It is in group 1 and
   * meets group 2. The ball is then removed.
   */
  const drop = async (x: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", x, 6, { fixedRotation: true });
    physics.addBallCollider(id, 0.5, { layer: 1, mask: 2 });
    await advance(180);
    const end = physics.getPosition(id)?.y ?? Number.NaN;
    engine.destroyEntity(id);
    return end;
  };
  const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
  const define = (setup: () => void) =>
    defineActor(prefab, () => {
      setup();
      return {};
    });
  /** A spawn and a despawn of an actor whose factory is `setup`. */
  const actorOf = async (setup: () => void) => {
    const def = define(setup);
    await engine.use(def._plugin);
    return {
      spawn: () => engine.run(() => useActor(def).spawn()),
      despawn: (id: EntityId) => engine.run(() => useActor(def).despawn(id)),
    };
  };
  const spawn = async (setup: () => void) => spawned((await actorOf(setup)).spawn);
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
  return { engine, physics, warnings, calls, advance, at, drop, actorOf, spawn, pooled };
}

/** The body handle a factory keeps. */
function holder() {
  let body: StaticBodyHandle | undefined;
  const declare = (options?: Options) => (body = useStaticBody(options));
  const held = () => {
    if (body === undefined) throw new Error("no body handle");
    return body;
  };
  return { declare, held };
}

/** A sphere of radius 1, on the body. */
const round = () => void useSphereCollider({ radius: 1 });
const leftSphere = () => void useSphereCollider({ radius: 1, offsetX: -4 });
/** The shapes the service puts on the body, each one as high as `round`. */
const serviceShapes = [
  (id: EntityId) => usePhysics2D().addBoxCollider(id, 1, 1),
  (id: EntityId) => usePhysics2D().addBallCollider(id, 1),
];
const rightCapsule = () => void useCapsuleCollider({ radius: 0.5, height: 4, offsetX: 4 });

/** Where a ball rests on a shape: its x, then its height. */
const LEFT = [-4, 1.5] as const;
const RIGHT = [4, 2.5] as const;

/** Rest heights are read to 0.05 world units. */
const near = (value: number, expected: number) => expect(value).toBeCloseTo(expected, 1);
/** A ball that nothing held is far below the body. */
const fell = (value: number) => expect(value).toBeLessThan(-5);
const holds = (value: number, expected: number | false) =>
  expected === false ? fell(value) : near(value, expected);

describe("the 2D static body of the actor", () => {
  it("a ball rests on a shaped static body", async () => {
    const body = () => void useStaticBody();
    const cases = [
      [[leftSphere], [LEFT]],
      [[rightCapsule], [RIGHT]],
      [
        [leftSphere, rightCapsule],
        [LEFT, RIGHT],
      ],
      [
        [rightCapsule, leftSphere],
        [LEFT, RIGHT],
      ],
    ] as const;
    for (const [shapes, rests] of cases) {
      for (const parts of [
        [body, ...shapes],
        [...shapes, body],
      ]) {
        const world = await openWorld();
        const id = await world.spawn(() => {
          for (const part of parts) part();
        });
        expect(world.calls()).toEqual([1, 0]);
        expect(world.physics.getBodyKind(id)).toBe("fixed");
        for (const [x, rest] of rests) near(await world.drop(x), rest);
      }
    }
    // A shape of the service is in the world too. A kinematic body that stands still holds alike.
    for (const actorBody of [useStaticBody, useKinematicBody]) {
      for (const shape of serviceShapes) {
        const world = await openWorld();
        await world.spawn(() => {
          actorBody();
          shape(useEntityId());
        });
        near(await world.drop(0), 1.5);
      }
    }
  });

  it("a pooled static body holds again after a release", async () => {
    const setup = () => {
      useStaticBody();
      round();
    };
    const world = await openWorld();
    const actor = await world.pooled(setup);
    near(await world.drop(0), 1.5);
    await actor.release();
    fell(await world.drop(0));
    actor.acquire();
    // The build export only: the balls of `drop` use the old body export.
    expect(world.calls()[0]).toBe(2);
    near(await world.drop(0), 1.5);

    const gone = await openWorld();
    const { spawn, despawn } = await gone.actorOf(setup);
    const id = spawned(spawn);
    near(await gone.drop(0), 1.5);
    despawn(id);
    await gone.advance(1);
    expect(gone.physics.hasBody(id)).toBe(false);
    fell(await gone.drop(0));
    spawned(spawn);
    near(await gone.drop(0), 1.5);
  });

  it("a bare static body holds nothing", async () => {
    const world = await openWorld();
    const { spawn } = await world.actorOf(() => void useStaticBody());
    const id = spawned(spawn);
    spawned(spawn);
    fell(await world.drop(0));
    expect(world.physics.getBodyKind(id)).toBe("fixed");
    const bare = world.warnings.filter((m) => m.includes("PHYSICS2D:BODY_WITHOUT_COLLIDER"));
    expect(bare).toHaveLength(__GWEN_DEV__ ? 1 : 0);
  });

  it("body layer and mask reach every shape", async () => {
    // The ball is in group 1 and meets group 2.
    const cases = [
      [{ layer: 2, mask: 1 }, true],
      [{ layer: 4, mask: 1 }, false],
      [{ layer: 2, mask: 4 }, false],
      [{ mask: 0 }, false],
      [{ layer: 0 }, false],
    ] as const;
    for (const [filter, holding] of cases) {
      const body = () => void useStaticBody(filter);
      const late = () => {
        // A use of the body builds it: the shapes join a built body.
        useStaticBody(filter).teleport(0, 0);
        leftSphere();
        rightCapsule();
      };
      for (const parts of [
        [body, leftSphere, rightCapsule],
        [leftSphere, rightCapsule, body],
        [late],
      ]) {
        const world = await openWorld();
        const actor = await world.pooled(() => {
          for (const part of parts) part();
        });
        for (const life of [1, 2]) {
          if (life === 2) await actor.again();
          for (const [x, rest] of [LEFT, RIGHT]) holds(await world.drop(x), holding && rest);
        }
      }
    }
  });

  it("a filter on a shape wins", async () => {
    const cases: [body: Filter, shape: Filter, holding: boolean][] = [
      // Its own layer, the mask of the body.
      [{ layer: 4, mask: 1 }, { layer: 2 }, true],
      [{ layer: 2, mask: 4 }, { layer: 2 }, false],
      // Its own mask, the layer of the body.
      [{ layer: 2, mask: 4 }, { mask: 1 }, true],
      [{ layer: 4, mask: 1 }, { mask: 1 }, false],
      // Zero is a value, not a missing one.
      [{ layer: 2, mask: 1 }, { mask: 0 }, false],
      [{ layer: 2, mask: 1 }, { layer: 0 }, false],
    ];
    for (const [body, shape, holding] of cases) {
      for (const early of [false, true]) {
        const world = await openWorld();
        await world.spawn(() => {
          const handle = useStaticBody(body);
          if (early) handle.teleport(0, 0);
          useSphereCollider({ radius: 1, ...shape });
        });
        holds(await world.drop(0), holding && 1.5);
      }
    }
  });

  it("a factory use builds the static body", async () => {
    type Use = (body: StaticBodyHandle, id: EntityId) => unknown;
    const uses: [use: Use, x: number][] = [
      [(body) => body.bodyId, 0],
      [(body) => body.teleport(9, 0), 9],
      [(_body, id) => usePhysics2D().getPosition(id), 0],
    ];
    for (const [use, x] of uses) {
      const world = await openWorld();
      let seen: number[] = [];
      await world.spawn(() => {
        useTransform();
        use(useStaticBody(), useEntityId());
        seen = world.calls();
        round();
      });
      expect(seen).toEqual([1, 0]);
      expect(world.calls()).toEqual([1, 0]);
      near(await world.drop(x), 1.5);
    }
  });

  it("disable, enable and teleport move the collider", async () => {
    const world = await openWorld();
    const floor = holder();
    let first: number | undefined;
    const id = await world.spawn(() => {
      useTransform();
      first = floor.declare().bodyId;
      round();
    });
    const body = floor.held();
    const live = () => bodySeams.get(world.physics)?.st.handleBySlot.get(entityIndex(id));
    expect(first).toBe(live());
    near(await world.drop(0), 1.5);
    body.teleport(10, 0);
    near(await world.drop(10), 1.5);
    fell(await world.drop(0));
    const handle = body.bodyId;
    body.disable();
    expect([body.active, body.bodyId]).toEqual([false, handle]);
    fell(await world.drop(10));
    body.enable();
    expect(body.active).toBe(true);
    expect(body.bodyId).toBe(live());
    near(await world.drop(10), 1.5);
  });

  it("an inactive static body ignores teleport", async () => {
    const world = await openWorld();
    const floor = holder();
    let reset: unknown[] = [];
    const actor = await world.pooled(() => {
      useTransform();
      const body = floor.declare();
      round();
      const id = useEntityId();
      onReset(() => {
        const before = world.at(id);
        const builds = world.calls()[0];
        body.teleport(50, 60);
        body.disable();
        body.enable();
        const handle = typeof body.bodyId;
        reset = [body.active, handle, world.calls()[0] === builds, world.at(id), before];
      });
    });
    const body = floor.held();
    const state = () => [body.active, world.physics.hasBody(actor.id), world.calls()[0]];
    /** Every use but `enable`, which a disabled body obeys. */
    const poke = () => {
      body.teleport(9, 9);
      body.disable();
      return typeof body.bodyId;
    };
    body.disable();
    expect(poke()).toBe("number");
    expect(state()).toEqual([false, false, 1]);
    body.enable();
    expect(state()).toEqual([true, true, 2]);
    await actor.release();
    // Released: the body is frozen where it was.
    const frozen = world.at(actor.id);
    poke();
    body.enable();
    expect(state()).toEqual([false, true, 2]);
    expect(world.at(actor.id)).toEqual(frozen);
    actor.acquire();
    const [active, type, unbuilt, after, before] = reset;
    expect([active, type, unbuilt]).toEqual([false, "number", true]);
    expect(after).toEqual(before);
    expect(state()).toEqual([true, true, 3]);
    expect(world.at(actor.id)).toEqual([0, 0]);
    near(await world.drop(0), 1.5);

    // Disabled in one life: the next one starts active.
    body.disable();
    await actor.again();
    expect(body.active).toBe(true);
    near(await world.drop(0), 1.5);
  });

  it("a second static body is refused", async () => {
    const world = await openWorld();
    const fixed = () => void useStaticBody();
    const kinematic = () => void useKinematicBody();
    const refused = async (parts: readonly (() => void)[]) => {
      const { spawn } = await world.actorOf(() => {
        for (const part of parts) part();
      });
      return thrown(spawn);
    };
    const named: [parts: (() => void)[], calls: string][] = [
      [[fixed, fixed], "useStaticBody() and useStaticBody()"],
      [[fixed, kinematic], "useStaticBody() and useKinematicBody()"],
      [[kinematic, fixed], "useKinematicBody() and useStaticBody()"],
    ];
    for (const [parts, calls] of named) {
      expect(await refused(parts)).toMatchObject({
        code: "PHYSICS2D:BODY_ALREADY_EXISTS",
        message: expect.stringContaining(calls),
      });
    }
    const olds = [() => void useBoxCollider({ w: 1, h: 1 }), () => void useDynamicBody()];
    for (const old of olds) {
      for (const order of [
        [fixed, old],
        [old, fixed],
      ]) {
        expect(await refused(order)).toMatchObject({ code: "PHYSICS2D:BODY_ALREADY_EXISTS" });
      }
    }
  });

  it.runIf(__GWEN_DEV__)("no false warning", async () => {
    // Dev only: production logs no such warning, with or without the fix.
    for (const body of [useStaticBody, useKinematicBody]) {
      for (const shape of serviceShapes) {
        const world = await openWorld();
        let shaped = true;
        const { spawn, despawn } = await world.actorOf(() => {
          body();
          if (shaped) shape(useEntityId());
        });
        const bare = () =>
          world.warnings.filter((m) => m.includes("PHYSICS2D:BODY_WITHOUT_COLLIDER"));
        const id = spawned(spawn);
        expect(bare()).toEqual([]);
        near(await world.drop(0), 1.5);
        despawn(id);
        await world.advance(1);
        // The same actor with no shape still warns.
        shaped = false;
        spawned(spawn);
        expect(bare()).toHaveLength(1);
      }
    }
  });
});
