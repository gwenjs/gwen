/**
 * One body composable per actor, and the dev warning of a body with no collider. Real WASM, real
 * `defineActor`, `defineActorPool` and `hotReplaceActor`, small composables on the record of
 * physics-core and its 2D encoder.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useEntityId,
  type ActorDefinition,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { hotReplaceActor } from "@gwenjs/core/testing";
import { Types, type EntityId, type GwenLogEntry } from "@gwenjs/schema";
import "../../src/augment";
import { usePhysics2D } from "../../src/composables";
import { useActorBody2D, type Body2D, type Collider2D } from "../../src/plugin/actor-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { BodyKind, CollisionContact } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "ActorBodyRulesMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
const CODE = "PHYSICS2D:BODY_WITHOUT_COLLIDER";

afterEach(disposeWorlds);

/** A body composable named `composable`. */
const bodyComposable =
  (kind: BodyKind, composable: string) =>
  (options: Omit<Body2D, "kind"> = {}) => {
    const record = useActorBody2D(usePhysics2D());
    record.declare({ kind, ...options }, composable);
    return record;
  };
const useDynamicBody = bodyComposable("dynamic", "useDynamicBody");
const useStaticBody = bodyComposable("fixed", "useStaticBody");

const useShape = (collider: Collider2D) => useActorBody2D(usePhysics2D()).add(collider);
const box = (): Collider2D => ({ shape: "box", hw: 0.5, hh: 0.5 });

/** A real physics2d world without gravity. Its contacts, warnings and error logs are kept. */
async function openWorld() {
  const logged: GwenLogEntry[] = [];
  const provider = { handle: (line: GwenLogEntry) => void logged.push(line) };
  const { handle, wasm } = await openEngine(64, { providers: [provider], minLevel: "warn" });
  const { engine } = handle;
  const gravity = { x: 0, y: 0 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const contacts: CollisionContact[] = [];
  engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
  // Counts the build calls, around the real export.
  const builds = { count: 0 };
  const build = wasm.physics_build_bodies.bind(wasm);
  wasm.physics_build_bodies = (length) => {
    builds.count += 1;
    build(length);
  };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** The messages that carry the code of a body with no collider. */
  const warned = () => logged.map((line) => line.message).filter((text) => text.includes(CODE));
  const errors = () => logged.filter((line) => line.level === "error");
  /** An actor whose factory is `setup`. No `name`: core gives one. */
  const define = (setup: () => void, name?: string) => {
    const factory = () => {
      setup();
      return {};
    };
    return name === undefined ? defineActor(Prefab, factory) : defineActor(name, Prefab, factory);
  };
  type Def = ReturnType<typeof define>;
  const spawn = async (def: Def, at: [number, number] = [0, 0]) => {
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at }));
  };
  const pooled = async <P, A>(def: ActorDefinition<P, A>) => {
    await engine.use(def._plugin);
    // Room to spare: a full pool logs an error.
    const poolDef = defineActorPool(def, { size: 4 });
    await engine.use(poolDef.plugin);
    return engine.run(() => useActorPool(poolDef));
  };
  return {
    ...{ engine, physics, contacts, builds, advance, warned, errors },
    ...{ define, spawn, pooled },
  };
}

describe("the rules of an actor body", () => {
  it("two body composables in one actor throw an error that names both calls", async () => {
    const cases = [
      [useDynamicBody, useStaticBody, "useDynamicBody() and useStaticBody()"],
      [useStaticBody, useDynamicBody, "useStaticBody() and useDynamicBody()"],
      [useDynamicBody, useDynamicBody, "useDynamicBody() and useDynamicBody()"],
    ] as const;
    for (const [first, second, named] of cases) {
      for (const built of [false, true]) {
        const world = await openWorld();
        let refused: EntityId | undefined;
        const twice = world.define(() => {
          refused = useEntityId();
          const body = first();
          useShape(box());
          if (built) body.build();
          second();
        }, "Twice");
        await world.engine.use(twice._plugin);
        const error = thrown(() => void world.engine.run(() => useActor(twice).spawn()));
        expect(error).toMatchObject({
          code: "PHYSICS2D:BODY_ALREADY_EXISTS",
          message: expect.stringContaining(named),
        });
        // Before any world call: the only build is the one the factory asked for.
        expect(world.builds.count).toBe(built ? 1 : 0);
        if (refused === undefined) throw new Error("the factory did not run");
        expect([world.engine.isAlive(refused), world.physics.hasBody(refused)]).toEqual([
          false,
          false,
        ]);
        // A ball where the refused box was meets nothing.
        const probe = world.engine.createEntity();
        world.physics.addRigidBody(probe, "dynamic", 0, 0);
        world.physics.addBallCollider(probe, 0.5);
        await world.advance(2);
        expect(world.contacts).toEqual([]);

        const good = world.define(() => void useDynamicBody(), "Alone");
        const next = await world.spawn(good, [5, 0]);
        expect([world.physics.hasBody(next), world.physics.getBodyKind(next)]).toEqual([
          true,
          "dynamic",
        ]);
        expect(world.warned()).toHaveLength(__GWEN_DEV__ ? 1 : 0);
      }
    }
  });

  it.runIf(__GWEN_DEV__)(
    "a body with no collider builds, and a dev build warns once per actor name",
    async () => {
      const world = await openWorld();
      const ghost = world.define(
        () => void useDynamicBody({ initialVelocity: { vx: 2, vy: 0 } }),
        "Ghost",
      );
      const first = await world.spawn(ghost);
      await world.spawn(ghost, [0, 5]);
      await world.advance(30);
      expect(world.physics.getPosition(first)?.x).toBeCloseTo(1, 1);
      expect(world.warned()).toEqual([expect.stringContaining('actor "Ghost"')]);
      expect(world.warned()[0]).toContain("nothing can touch it");
      expect(world.warned()[0]).toContain("Add a collider");

      await world.spawn(world.define(() => void useStaticBody(), "Wraith"));
      // Without a name, core calls an actor `actor-<n>`: two definitions, two names.
      const unnamed = [0, 1].map(() => world.define(() => void useStaticBody()));
      for (const def of [...unnamed, ...unnamed]) await world.spawn(def);
      const names = ["Ghost", "Wraith", ...unnamed.map((def) => def.__actorName__)];
      expect(names[2]).toMatch(/^actor-\d+$/);
      expect(world.warned()).toEqual(
        names.map((name) => expect.stringContaining(`actor "${name}"`)),
      );

      const other = await openWorld();
      await other.spawn(ghost);
      expect([other.warned().length, world.warned().length]).toEqual([1, 4]);
    },
  );

  it.runIf(__GWEN_DEV__)("no warning when the actor has a collider", async () => {
    const world = await openWorld();
    const setups = {
      Before: () => {
        useShape(box());
        useDynamicBody();
      },
      After: () => {
        useDynamicBody();
        useShape(box());
      },
      Built: () => {
        useDynamicBody().build();
        useShape(box());
      },
      Removed: () => {
        useDynamicBody();
        useShape(box()).remove();
      },
      Alone: () => void useShape(box()),
      // The control: this one has no collider.
      Bare: () => void useDynamicBody(),
    };
    for (const [name, setup] of Object.entries(setups)) {
      await world.spawn(world.define(setup, name));
    }
    expect(world.warned()).toEqual([expect.stringContaining('actor "Bare"')]);
  });

  it.runIf(__GWEN_DEV__)(
    "a new life, disable, enable and a hot swap bring no error and no second warning",
    async () => {
      const world = await openWorld();
      let record: ReturnType<typeof useDynamicBody> | undefined;
      const version = (useBody: typeof useDynamicBody) =>
        world.define(() => {
          record = useBody();
        }, "Bare");
      const [old, next] = [version(useDynamicBody), version(useStaticBody)];
      const pool = await world.pooled(old);
      const id = pool.acquire();
      await world.advance(1);
      pool.release(id);
      await world.advance(1);
      pool.acquire();
      record?.disable();
      record?.enable();
      await world.advance(1);
      await hotReplaceActor(old, next);
      await world.advance(1);

      expect([world.physics.hasBody(id), world.physics.getBodyKind(id)]).toEqual([true, "fixed"]);
      expect(world.errors()).toEqual([]);
      expect(world.warned()).toEqual([expect.stringContaining('actor "Bare"')]);
    },
  );
});
