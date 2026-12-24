/**
 * The life of an actor body: pool release and reuse, `disable()` / `enable()`, hot swap. Real
 * WASM, real `defineActorPool` and `hotReplaceActor`, small composables on the record of
 * physics-core and its 2D encoder.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onRelease,
  onReset,
  useActor,
  useActorPool,
  useEntityId,
  type ActorDefinition,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { defineScene, onEnter } from "#gwen/scene";
import * as testing from "@gwenjs/core/testing";
import type { ActorBody } from "@gwenjs/physics-core";
import { Types, type EntityId, type GwenLogEntry } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { useActorBody2D, type Body2D, type Collider2D } from "../../src/plugin/actor-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { BodyKind, CollisionContact } from "../../src/types/index";
import { disposeWorlds, openEngine } from "../support/build-world";

const Marker = defineComponent({
  name: "ActorBodyLifeMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

type Swap = <P, A>(prev: ActorDefinition<P, A>, next: ActorDefinition<P, A>) => Promise<unknown>;
/** Read as optional: a missing export fails an assertion, not the import. */
const entry: { createRealEngine: unknown; hotReplaceActor?: Swap } = testing;

/** Read as optional for the same reason. */
type Lived = ActorBody<Body2D, Collider2D> & {
  disable?(): void;
  enable?(): void;
  readonly active?: boolean;
};

afterEach(disposeWorlds);

/** A body composable: a use builds the body, then acts only on an active one. */
function useBody(kind: BodyKind, options: Omit<Body2D, "kind"> = {}) {
  const physics = usePhysics2D();
  const id = useEntityId();
  const record: Lived = useActorBody2D(physics);
  record.declare({ kind, ...options }, "useBody");
  return {
    record,
    impulse(x: number, y: number): void {
      record.build();
      if (record.active ?? true) physics.applyImpulse(id, x, y);
    },
  };
}

const useShape = (collider: Collider2D) => useActorBody2D(usePhysics2D()).add(collider);

const box = (more: { offsetX?: number; isSensor?: boolean } = {}): Collider2D => ({
  shape: "box",
  hw: 0.5,
  hh: 0.5,
  ...more,
});

/** A real physics2d world at one world unit per metre. Its contacts and error logs are kept. */
async function openWorld() {
  const logged: GwenLogEntry[] = [];
  const provider = { handle: (line: GwenLogEntry) => void logged.push(line) };
  const { handle, wasm } = await openEngine(64, { providers: [provider], minLevel: "error" });
  const { engine } = handle;
  const gravity = { x: 0, y: 0 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const events: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => void events.push(...list));
  // Counts the build calls that returned, around the real export.
  const builds = { count: 0 };
  const build = wasm.physics_build_bodies.bind(wasm);
  wasm.physics_build_bodies = (length) => {
    build(length);
    builds.count += 1;
  };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  const pose = (id: EntityId) => physics.getPosition(id);
  const speed = (id: EntityId) => physics.getLinearVelocity(id);
  /** An actor whose factory is `setup`. */
  const define = (setup: () => void, name = "Lived") =>
    defineActor(name, Prefab, () => {
      setup();
      return {};
    });
  type Def = ReturnType<typeof define>;
  const pooled = async (def: Def) => {
    await engine.use(def._plugin);
    // Room to spare: a full pool logs an error.
    const poolDef = defineActorPool(def, { size: 4 });
    await engine.use(poolDef.plugin);
    return engine.run(() => useActorPool(poolDef));
  };
  const spawn = async (def: Def, at: [number, number] = [0, 0]) => {
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at }));
  };
  const other = (c: CollisionContact, id: EntityId) =>
    c.entityA === id ? c.entityB : c.entityB === id ? c.entityA : undefined;
  /** `started` of each event that names both. */
  const between = (a: EntityId, b: EntityId) =>
    events.filter((c) => other(c, a) === b).map((c) => c.started);
  /** A fixed square sensor made by the service. */
  const sensor = (x: number, y: number, half: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, y);
    physics.addBoxCollider(id, half, half, { isSensor: true });
    return id;
  };
  /** A ball of radius 0.2 made by the service, moving at `vy`. */
  const ball = (x: number, y: number, vy = 0, isSensor = true) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", x, y, { initialVelocity: { vx: 0, vy } });
    physics.addBallCollider(id, 0.2, { isSensor });
    return id;
  };
  /** At each `x` on the axis, the collider id of `id` a still ball sensor touches, else `null`. */
  const touched = async (id: EntityId, xs: readonly number[]) => {
    const probes = xs.map((x) => ball(x, 0));
    await advance(2);
    const seen = probes.map((probe) => {
      const hit = events.find((c) => c.started && other(c, probe) === id);
      return (hit?.entityA === id ? hit.aColliderId : hit?.bColliderId) ?? null;
    });
    for (const probe of probes) engine.destroyEntity(probe);
    return seen;
  };
  /** A `keepAlive` scene with one actor of `def`: `sleep` pushes over it, `wake` comes back. */
  const kept = async (def: Def) => {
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
    await testing.startScenes(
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
    ...{ engine, physics, events, logged, builds, advance, pose, speed },
    ...{ define, pooled, spawn, between, sensor, ball, touched, kept },
  };
}

const near = (values: readonly (number | undefined)[], expected: readonly number[]) =>
  expect(values.map((value) => Math.round((value ?? Number.NaN) * 10) / 10 + 0)).toEqual(expected);

describe("the life of an actor body", () => {
  it("a pool release freezes the body and the other side gets its end event", async () => {
    const world = await openWorld();
    const zone = world.sensor(0, 0, 50);
    const pool = await world.pooled(
      world.define(() => {
        useBody("dynamic", { initialVelocity: { vx: 1, vy: 0 } });
        useShape(box());
      }),
    );
    const id = pool.acquire();
    await world.advance(3);
    pool.release(id);
    await world.advance(1);
    const frozen = world.pose(id);
    await world.advance(5);
    expect(world.physics.hasBody(id)).toBe(true);
    expect(world.pose(id)).toEqual(frozen);
    expect(world.between(id, zone)).toEqual([true, false]);

    pool.acquire();
    await world.advance(3);
    // Flushed at the end of this step: no step runs before the acquire.
    pool.release(id);
    await world.advance(1);
    world.events.length = 0;
    pool.acquire();
    await world.advance(3);
    expect(world.between(id, zone).sort()).toEqual([false, true]);
  });

  it("a reuse starts at the new pose with no velocity", async () => {
    const world = await openWorld();
    // The moving box clips the lower edge of this wall: it comes out moving and spinning.
    const wall = world.engine.createEntity();
    world.physics.addRigidBody(wall, "fixed", 3, 0.8);
    world.physics.addBoxCollider(wall, 0.5, 0.5);
    const zone = world.sensor(-20, 10, 2);
    let kick = false;
    const pool = await world.pooled(
      world.define(() => {
        const body = useBody("dynamic");
        useShape(box());
        onReset(() => {
          if (kick) body.impulse(0, 4);
        });
      }),
    );
    const id = pool.acquire();
    world.physics.setLinearVelocity(id, 5, 0);
    await world.advance(60);
    const turned = world.pose(id)?.rotation ?? 0;
    await world.advance(5);
    expect(Math.abs((world.pose(id)?.rotation ?? 0) - turned)).toBeGreaterThan(0.05);
    pool.release(id);
    await world.advance(2);
    world.events.length = 0;

    let before = world.builds.count;
    pool.acquire({ at: [-20, 10], rotation: 0.5 });
    expect(world.builds.count - before).toBe(1);
    const read = () => {
      const at = world.pose(id);
      return [at?.x, at?.y, at?.rotation, world.speed(id)?.x, world.speed(id)?.y];
    };
    near(read(), [-20, 10, 0.5, 0, 0]);
    await world.advance(30);
    near(read(), [-20, 10, 0.5, 0, 0]);
    expect(world.between(id, zone)).toEqual([true]);

    pool.release(id);
    await world.advance(2);
    kick = true;
    before = world.builds.count;
    pool.acquire({ at: [-20, 10] });
    await world.advance(1);
    expect(world.builds.count - before).toBe(1);
    near([world.speed(id)?.x, world.speed(id)?.y], [0, 4]);

    const thrown = await world.pooled(
      world.define(() => void useBody("dynamic", { initialVelocity: { vx: 2, vy: 0 } }), "Thrown"),
    );
    const flying = thrown.acquire({ at: [0, 30] });
    world.physics.setLinearVelocity(flying, 0, 7);
    thrown.release(flying);
    await world.advance(2);
    thrown.acquire({ at: [0, 40] });
    near([world.speed(flying)?.x, world.speed(flying)?.y, world.pose(flying)?.y], [2, 0, 40]);
  });

  it("disable then enable keeps every collider and its changes", async () => {
    const world = await openWorld();
    let record: Lived | undefined;
    const handles: ReturnType<typeof useShape>[] = [];
    const id = await world.spawn(
      world.define(() => {
        const body = useBody("fixed");
        record = body.record;
        for (const offsetX of [-8, -4, 0]) handles.push(useShape(box({ offsetX })));
        handles.push(useShape(box({ offsetX: 4, isSensor: true })));
        record.build();
        handles.push(useShape(box({ offsetX: 8 })));
      }),
    );
    const [removed, off, bouncy] = handles;
    removed?.remove();
    if (off) off.enabled = false;
    const before = world.builds.count;
    record?.disable?.();
    expect([record?.active, world.physics.hasBody(id)]).toEqual([false, false]);
    bouncy?.setMaterial({ restitution: 1 });
    for (const offsetX of [12, 16, 20]) {
      const added = record?.add(box({ offsetX }));
      if (added) handles.push(added);
    }
    const [, , , , , , gone, still] = handles;
    gone?.remove();
    if (still) still.enabled = false;
    record?.enable?.();
    expect([record?.active, world.physics.hasBody(id), world.builds.count - before]).toEqual([
      true,
      true,
      1,
    ]);
    const xs = [-8, -4, 0, 4, 8, 12, 16, 20];
    expect(await world.touched(id, xs)).toEqual([null, null, 2, 3, 4, 5, null, null]);
    expect(handles.map((handle) => handle.enabled)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    const thrown = world.ball(0, 2, -6, false);
    await world.advance(30);
    expect(world.speed(thrown)?.y).toBeGreaterThan(2);

    // `pose` places the factory build only.
    let posed: Lived | undefined;
    const at = await world.spawn(
      world.define(() => {
        posed = useBody("dynamic", { pose: { x: 2, y: 5 } }).record;
      }, "Posed"),
      [20, 30],
    );
    near([world.pose(at)?.x, world.pose(at)?.y], [2, 5]);
    posed?.disable?.();
    posed?.enable?.();
    near([world.pose(at)?.x, world.pose(at)?.y], [20, 30]);
  });

  it("an early disable builds nothing", async () => {
    const world = await openWorld();
    let record: Lived | undefined;
    const id = await world.spawn(
      world.define(() => {
        record = useBody("dynamic").record;
        useShape(box());
        record.disable?.();
        record.disable?.();
      }),
    );
    expect([world.builds.count, world.physics.hasBody(id), record?.active]).toEqual([
      0,
      false,
      false,
    ]);
    record?.enable?.();
    record?.enable?.();
    expect([world.builds.count, world.physics.hasBody(id), record?.active]).toEqual([
      1,
      true,
      true,
    ]);
    record?.disable?.();
    record?.disable?.();
    record?.enable?.();
    expect([world.builds.count, world.logged]).toEqual([2, []]);
  });

  it("a use of a released actor's body does nothing", async () => {
    const world = await openWorld();
    let body: ReturnType<typeof useBody> | undefined;
    let shape: ReturnType<typeof useShape> | undefined;
    const during: unknown[] = [];
    const use = () => {
      body?.impulse(5, 0);
      body?.record.disable?.();
      body?.record.enable?.();
      during.push(body?.record.active);
    };
    const pool = await world.pooled(
      world.define(() => {
        body = useBody("dynamic", { fixedRotation: true });
        shape = useShape(box());
        onRelease(use);
      }),
    );
    const id = pool.acquire();
    await world.advance(1);
    const before = world.builds.count;
    pool.release(id);
    await world.advance(1);
    use();
    body?.record.disable?.();
    expect(during).toEqual([false, false]);
    expect([world.physics.hasBody(id), world.speed(id)?.x, world.builds.count - before]).toEqual([
      true,
      0,
      0,
    ]);
    if (shape) shape.enabled = false;
    body?.record.add(box({ offsetX: 4 }));

    pool.acquire();
    await world.advance(2);
    expect([body?.record.active, world.speed(id)?.x, world.builds.count - before]).toEqual([
      true,
      0,
      1,
    ]);
    expect(await world.touched(id, [0, 4])).toEqual([null, 1]);

    // Asleep with its `keepAlive` scene: no release, the body is only frozen.
    const asleep = await openWorld();
    let live: ReturnType<typeof useBody> | undefined;
    const scene = await asleep.kept(
      asleep.define(() => {
        live = useBody("dynamic", { fixedRotation: true });
        useShape(box());
      }, "Asleep"),
    );
    await scene.sleep();
    const built = asleep.builds.count;
    live?.impulse(5, 0);
    live?.record.disable?.();
    live?.record.enable?.();
    expect(live?.record.active).toBe(false);
    live?.record.disable?.();
    const state = () => [
      asleep.physics.hasBody(scene.id),
      asleep.speed(scene.id)?.x,
      asleep.builds.count - built,
    ];
    expect(state()).toEqual([true, 0, 0]);
    await scene.wake();
    await asleep.advance(2);
    expect([live?.record.active, ...state()]).toEqual([true, true, 0, 0]);
    expect(await asleep.touched(scene.id, [0])).toEqual([0]);
  });

  it("a life that ended disabled starts enabled", async () => {
    const world = await openWorld();
    const zone = world.sensor(0, 0, 3);
    let record: Lived | undefined;
    let other: ReturnType<typeof useShape> | undefined;
    let disableIn: "release" | "reset" | undefined;
    const pool = await world.pooled(
      world.define(() => {
        record = useBody("dynamic").record;
        useShape(box());
        other = useShape(box({ offsetX: 2 }));
        onRelease(() => {
          if (disableIn === "release") record?.disable?.();
        });
        onReset(() => {
          if (disableIn === "reset") record?.disable?.();
        });
      }),
    );
    const id = pool.acquire();
    const nextLife = async () => {
      pool.release(id);
      await world.advance(2);
      world.events.length = 0;
      pool.acquire();
      await world.advance(2);
      return [record?.active, world.physics.hasBody(id)];
    };
    if (other) other.enabled = false;
    record?.disable?.();
    expect(world.physics.hasBody(id)).toBe(false);
    expect(await nextLife()).toEqual([true, true]);
    expect(await world.touched(id, [0, 2])).toEqual([0, null]);

    disableIn = "release";
    expect(await nextLife()).toEqual([true, true]);

    disableIn = "reset";
    const before = world.builds.count;
    expect(await nextLife()).toEqual([false, false]);
    expect([world.pose(id), world.between(id, zone), world.builds.count - before]).toEqual([
      null,
      [],
      0,
    ]);
    expect(await world.touched(id, [0])).toEqual([null]);

    disableIn = undefined;
    expect(await nextLife()).toEqual([true, true]);
  });

  it.runIf(__GWEN_DEV__)("a hot swap leaves one body with the new colliders", async () => {
    for (const released of [false, true]) {
      const world = await openWorld();
      let record: Lived | undefined;
      const version = (offsetX: number) =>
        world.define(() => {
          record = useBody("dynamic").record;
          useShape(box({ offsetX }));
        }, "Swapped");
      const [old, next] = [version(0), version(4)];
      const pool = await world.pooled(old);
      const id = pool.acquire();
      await world.advance(1);
      if (released) pool.release(id);
      await world.advance(1);

      expect(typeof entry.hotReplaceActor).toBe("function");
      const before = world.builds.count;
      await entry.hotReplaceActor?.(old, next);
      expect([world.physics.hasBody(id), world.builds.count - before]).toEqual(
        released ? [false, 0] : [true, 1],
      );
      if (released) {
        // The new record saw no release: the dormant entity alone holds it back.
        record?.build();
        record?.disable?.();
        record?.enable?.();
        expect([record?.active, world.builds.count - before]).toEqual([false, 0]);
        pool.acquire();
      }
      expect(world.builds.count - before).toBe(1);
      expect(await world.touched(id, [0, 4])).toEqual([null, 0]);

      // A body the service already removed.
      world.physics.removeBody(id);
      record?.disable?.();
      pool.release(id);
      await world.advance(1);
      pool.acquire();
      expect(world.physics.hasBody(id)).toBe(true);
      world.physics.removeBody(id);
      pool.destroyAll();
      const fresh = pool.acquire();
      pool.destroyAll();
      expect([world.physics.hasBody(id), world.physics.hasBody(fresh)]).toEqual([false, false]);
      expect(await world.touched(fresh, [4])).toEqual([null]);
      expect(world.logged).toEqual([]);
    }
  });

  it("a throwing onReset, then a good life", async () => {
    for (const used of [false, true]) {
      const world = await openWorld();
      let failing = false;
      const pool = await world.pooled(
        world.define(() => {
          const body = useBody("dynamic", { fixedRotation: true });
          useShape(box());
          onReset(() => {
            if (!failing) return;
            if (used) body.impulse(3, 0);
            throw new Error("reset failed");
          });
        }),
      );
      const id = pool.acquire();
      world.physics.setLinearVelocity(id, 5, 0);
      await world.advance(1);
      pool.release(id);
      await world.advance(1);
      failing = true;
      expect(() => pool.acquire({ at: [10, 0] })).toThrow("reset failed");
      await world.advance(2);
      failing = false;
      const before = world.builds.count;
      expect(pool.acquire({ at: [20, 0] })).toBe(id);
      await world.advance(5);
      near([world.pose(id)?.x, world.speed(id)?.x], [20, 0]);
      expect(world.builds.count - before).toBe(1);
    }
  });

  it("two engines stay apart", async () => {
    const open = async () => {
      const world = await openWorld();
      let record: Lived | undefined;
      const pool = await world.pooled(
        world.define(() => {
          record = useBody("dynamic", { initialVelocity: { vx: 1, vy: 0 } }).record;
          useShape(box());
        }),
      );
      const id = pool.acquire();
      return { ...world, pool, id, record: () => record };
    };
    const one = await open();
    const two = await open();
    expect(two.id).toBe(one.id);
    one.record()?.disable?.();
    expect([one.physics.hasBody(one.id), two.physics.hasBody(two.id)]).toEqual([false, true]);
    one.pool.release(one.id);
    await one.advance(1);
    one.pool.acquire({ at: [5, 0] });
    await two.advance(60);
    near([two.pose(two.id)?.x, two.speed(two.id)?.x], [1, 1]);
    near([one.pose(one.id)?.x], [5]);
    expect([two.record()?.active, two.builds.count]).toEqual([true, 1]);
  });

  it.runIf(__GWEN_DEV__)("a sleeping swap builds at the wake", async () => {
    const world = await openWorld();
    const version = (offsetX: number) =>
      world.define(() => {
        useBody("dynamic");
        useShape(box({ offsetX }));
      }, "Sleeper");
    const [old, next] = [version(0), version(4)];
    const scene = await world.kept(old);
    const { id } = scene;
    await scene.sleep();

    expect(typeof entry.hotReplaceActor).toBe("function");
    const before = world.builds.count;
    await entry.hotReplaceActor?.(old, next);
    await world.advance(2);
    expect([world.physics.hasBody(id), world.builds.count - before]).toEqual([false, 0]);
    await scene.wake();
    expect([world.physics.hasBody(id), world.builds.count - before]).toEqual([true, 1]);
    expect(await world.touched(id, [0, 4])).toEqual([null, 0]);
    expect(world.logged).toEqual([]);
  });
});
