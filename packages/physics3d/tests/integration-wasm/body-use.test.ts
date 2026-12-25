/**
 * The three 3D body composables on the actor record: real WASM, real `defineActor` and
 * `defineActorPool`, dev and production.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onReset, useActor, useEntityId, useTransform3D } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import { hotReplaceActor, startScenes } from "@gwenjs/core/testing";
import type { EntityId } from "@gwenjs/schema";
import { usePhysics3D } from "../../src/composables";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useBulkStaticBoxes } from "../../src/composables/use-bulk-static-boxes";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useHeightfieldCollider } from "../../src/composables/use-heightfield-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import type { DynamicBodyHandle } from "../../src/types/bodies";
import {
  box,
  codeOf,
  convex,
  disposeActorWorlds,
  openActorWorld,
  square,
  useShape,
} from "../support/actor-world";

afterEach(disposeActorWorlds);

/** Half a turn about y: a box looks the same. */
const TURN = { x: 0, y: 1, z: 0, w: 0 };
const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const EXISTS = "PHYSICS3D:BODY_ALREADY_EXISTS";
/** Gravity does not move it, and a resting ball does not push it away. */
const HEAVY = { gravityScale: 0, mass: 100_000 };
const BODIES = [
  ["fixed", () => useStaticBody()],
  ["dynamic", () => useDynamicBody(HEAVY)],
  ["kinematic", () => useKinematicBody()],
] as const;

const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 10) / 10;

describe("the 3D body composables", () => {
  it("joins the body", async () => {
    const seen: string[] = [];
    const wanted: string[] = [];
    for (const [kind, composable] of BODIES) {
      const setups = {
        shapeFirst: () => {
          useShape(box());
          composable();
        },
        bodyFirst: () => {
          composable();
          useShape(box());
        },
        used: () => {
          void composable().bodyId;
          useShape(box());
        },
        service: () => {
          composable();
          usePhysics3D().addCollider(useEntityId(), { shape: BOX });
        },
      };
      for (const [name, setup] of Object.entries(setups)) {
        for (const pooled of [false, true]) {
          const row = `${kind} ${name} ${pooled}`;
          wanted.push(`${row} ${kind} true`);
          const world = await openActorWorld();
          try {
            const id = await (pooled ? world.reused(setup) : world.spawn(setup));
            const ball = world.ball(0);
            await world.advance(90);
            seen.push(`${row} ${world.physics.getBodyKind(id)} ${world.rests([ball])[0]}`);
          } catch (error: unknown) {
            seen.push(`${row} ${codeOf(error)}`);
          }
          await world.close();
        }
      }
    }
    expect(seen).toEqual(wanted);

    if (!__GWEN_DEV__) return;
    // A hot swap of a dormant actor: the service box is on its body, frozen until the wake.
    const world = await openActorWorld();
    const version = () =>
      world.define(() => {
        useStaticBody();
        useBoxCollider({ w: 1, h: 1, d: 1 });
      }, "Swapped");
    const [first, next] = [version(), version()];
    await world.engine.use(first._plugin);
    const Kept = defineScene(
      "Kept",
      () => {
        const actors = useActor(first);
        onEnter((_params, { fresh }) => void (fresh && actors.spawn()));
      },
      { keepAlive: true },
    );
    const Side = defineScene("Side", () => {});
    await startScenes(
      world.engine,
      (registry) => {
        registry.register(Kept);
        registry.register(Side);
      },
      "Kept",
    );
    await world.advance(1);
    const scenes = world.engine.inject("scenes");
    await world.engine.run(() => scenes.push("Side"));
    await world.advance(1);
    await hotReplaceActor(first, next);
    const early = world.ball(0);
    await world.advance(60);
    expect(world.y(early)).toBeLessThan(-1);
    world.engine.destroyEntity(early);
    await world.engine.run(() => scenes.back());
    const ball = world.ball(0);
    await world.advance(90);
    expect(world.rests([ball])).toEqual([true]);
    expect(world.messages("warn").filter((text) => text.includes("WITHOUT_COLLIDER"))).toEqual([]);
  });

  it("two composables", async () => {
    const world = await openActorWorld(0);
    const pairs = [
      ["useDynamicBody", useDynamicBody, "useStaticBody", useStaticBody],
      ["useStaticBody", useStaticBody, "useKinematicBody", useKinematicBody],
      ["useKinematicBody", useKinematicBody, "useDynamicBody", useDynamicBody],
      ["useDynamicBody", useDynamicBody, "useDynamicBody", useDynamicBody],
    ] as const;
    for (const [first, one, second, two] of pairs) {
      let caught: unknown;
      await world
        .spawn(() => {
          one();
          two();
        })
        .catch((error: unknown) => void (caught = error));
      expect(caught).toMatchObject({
        code: EXISTS,
        message: expect.stringContaining(`${first}() and ${second}()`),
      });
    }
    expect(world.physics.getBodyCount()).toBe(0);
  });

  it("every option", async () => {
    const world = await openActorWorld();
    const { physics } = world;
    let x = 0;
    const apart = () => ({ x: (x += 20), y: 0, z: 0 });

    // The mass is the total, 1 kg when none is given: an impulse of 10 gives 10 / mass.
    const speed = async (mass: number | undefined, shapes: () => void) => {
      const given = mass === undefined ? {} : { mass };
      try {
        const id = await world.spawn(() => {
          useDynamicBody({ ...given, gravityScale: 0, initialPosition: apart() });
          shapes();
        });
        await world.advance(1);
        physics.applyImpulse(id, { y: 10 });
        return round(world.velocity(id)?.y);
      } catch (error: unknown) {
        return codeOf(error);
      }
    };
    const shapes = [
      () => {},
      () => void useBoxCollider({ w: 2, h: 2, d: 2 }),
      () => {
        useBoxCollider({ w: 2, h: 2, d: 2 });
        useBoxCollider({ w: 1, h: 1, d: 1, offsetX: 3 });
      },
      () => void useConvexCollider({ vertices: convexCorners() }),
      () => void useShape(box()),
    ];
    for (const shape of shapes) {
      expect([await speed(5, shape), await speed(undefined, shape)]).toEqual([2, 10]);
    }
    // A body of the service keeps the old sum: its mass of 1 and 1 kg of box.
    const made = world.engine.createEntity();
    physics.createBody(made, { gravityScale: 0, initialPosition: apart() });
    physics.addCollider(made, { shape: BOX });
    await world.advance(1);
    physics.applyImpulse(made, { y: 10 });
    expect(round(world.velocity(made)?.y)).toBe(5);

    // A service shape turns the body as a record shape does.
    const spin = async (shape: () => void) => {
      const id = await world.spawn(() => {
        useDynamicBody({ gravityScale: 0, initialPosition: apart() });
        shape();
      });
      await world.advance(1);
      physics.applyAngularImpulse(id, { y: 1 });
      await world.advance(1);
      return round(physics.getAngularVelocity(id)?.y);
    };
    const serviceBox = () => void useBoxCollider({ w: 1, h: 1, d: 1 });
    expect([await spin(serviceBox), await spin(() => void useShape(box()))]).toEqual([6, 6]);

    // Start velocities, gravity, dampings and the rotation lock, with a record shape and none.
    const iterations: number[] = [];
    const solver = world.wasm.physics3d_set_body_solver_iterations.bind(world.wasm);
    world.wasm.physics3d_set_body_solver_iterations = (slot, count) => {
      iterations.push(count);
      return solver(slot, count);
    };
    const moving = async (options: object, shaped: boolean) => {
      const id = await world.spawn(() => {
        useDynamicBody({
          initialLinearVelocity: { x: 3 },
          initialAngularVelocity: { y: 2 },
          initialPosition: apart(),
          ...options,
        });
        if (shaped) useShape(box());
      });
      await world.advance(30);
      const state = physics.getBodyState(id);
      return [round(state?.linearVelocity.x), round(state?.angularVelocity.y), round(world.y(id))];
    };
    for (const shaped of [false, true]) {
      expect(await moving({ gravityScale: 0, quality: "esport" }, shaped)).toEqual([3, 2, 0]);
      const damped = { gravityScale: 0, linearDamping: 1, angularDamping: 5 };
      const [vx = 9, wy = 9] = await moving(damped, shaped);
      expect([vx < 2.5, wy < 1]).toEqual([true, true]);
      expect((await moving({}, shaped))[2]).toBeLessThan(-1);
      const locked = await world.spawn(() => {
        useDynamicBody({ gravityScale: 0, fixedRotation: true, initialPosition: apart() });
        if (shaped) useShape(box());
      });
      await world.advance(1);
      physics.applyAngularImpulse(locked, { y: 1 });
      expect(round(physics.getAngularVelocity(locked)?.y)).toBe(0);
    }
    expect(iterations).toEqual([2, 2]);

    // `layer` and `mask` are the default of record shapes, not of service shapes. The ball is of
    // layer 8 and meets layer 2 only.
    const holds = async (composable: () => void, byService: boolean) => {
      const still = await openActorWorld();
      await still.spawn(() => {
        composable();
        if (byService) usePhysics3D().addCollider(useEntityId(), { shape: BOX });
        else useShape(box());
      });
      const ball = still.engine.createEntity();
      still.physics.createBody(ball, { initialPosition: { x: 0, y: 2, z: 0 } });
      still.physics.addCollider(ball, {
        shape: { type: "sphere", radius: 0.25 },
        layer: 8,
        mask: 2,
      });
      await still.advance(90);
      return still.y(ball) > 0;
    };
    const heavy = (filter: object) => () => void useDynamicBody({ ...HEAVY, ...filter });
    expect([
      await holds(() => void useStaticBody({ layer: 2 }), false),
      await holds(() => void useStaticBody({ layer: 4 }), false),
      await holds(() => void useStaticBody({ layer: 2, mask: 1 }), false),
      await holds(() => void useStaticBody({ layer: 4 }), true),
      await holds(heavy({ layer: 2 }), false),
      await holds(heavy({ layer: 4 }), false),
    ]).toEqual([true, false, false, true, true, false]);
  });

  it("through the record", async () => {
    for (const start of [undefined, { x: 5, y: 0, z: 0 }]) {
      const world = await openActorWorld();
      const bodies: DynamicBodyHandle[] = [];
      let moveNode: ((x: number) => void) | undefined;
      let pool: Awaited<ReturnType<typeof world.pooled>>;
      let id: EntityId;
      try {
        pool = await world.pooled(() => {
          const node = useTransform3D();
          node.setPosition(1, 0, 0);
          moveNode = (x) => node.setPosition(x, 0, 0);
          const place = start && { initialPosition: start };
          const body = useDynamicBody({ ...HEAVY, initialRotation: TURN, ...place });
          useShape(box());
          bodies.push(body);
          onReset(() => {
            void body.bodyId;
            node.setPosition(7, 0, 0);
          });
        });
        id = pool.acquire();
      } catch (error: unknown) {
        expect(codeOf(error)).toBe("spawned");
        return;
      }
      const body = bodies[0];
      const at = () => round(world.physics.getBodyState(id)?.position.x);
      const turn = () => round(world.physics.getBodyState(id)?.rotation.y);
      const first = body?.bodyId;
      expect([at(), turn(), typeof first, body?.active]).toEqual([
        start?.x ?? 1,
        1,
        "number",
        true,
      ]);
      body?.enable();
      expect(body?.bodyId).toBe(first);

      body?.disable();
      expect([world.physics.hasBody(id), body?.active, body?.bodyId]).toEqual([
        false,
        false,
        first,
      ]);
      moveNode?.(3);
      body?.enable();
      expect([at(), turn(), body?.bodyId !== first]).toEqual([start?.x ?? 3, 1, true]);
      const ball = world.ball(start?.x ?? 3);
      await world.advance(90);
      expect(world.rests([ball])).toEqual([true]);
      world.engine.destroyEntity(ball);

      for (const disabled of [false, true]) {
        if (disabled) body?.disable();
        pool.release(id);
        await world.advance(1); // A release takes effect at the end of a frame.
        expect(body?.active).toBe(false);
        id = pool.acquire();
        expect([at(), turn(), body?.active]).toEqual([start?.x ?? 7, 1, true]);
      }
    }
  });

  it("bare body warns", async () => {
    const world = await openActorWorld(0);
    const made: string[] = [];
    const build = world.wasm.physics3d_build_bodies.bind(world.wasm);
    const add = world.wasm.physics3d_add_body.bind(world.wasm);
    world.wasm.physics3d_build_bodies = (length) => (made.push("record"), build(length));
    world.wasm.physics3d_add_body = (...args) => (made.push("add_body"), add(...args));
    const bare = world.define(() => void useDynamicBody(), "Bare");
    await world.spawnDef(bare);
    world.engine.run(() => bare._plugin.spawn());
    expect(made).toEqual(["record", "record"]); // A body alone is built from its record too.
    const shapes = {
      Box: () => useBoxCollider({ w: 1, h: 1, d: 1 }),
      Sphere: () => useSphereCollider({ radius: 0.5 }),
      Capsule: () => useCapsuleCollider({ radius: 0.5, height: 1 }),
      Convex: () => useConvexCollider({ vertices: convexCorners() }),
      Mesh: () => useMeshCollider(square()),
      Heightfield: () => useHeightfieldCollider({ heights: new Float32Array(4), rows: 2, cols: 2 }),
      Compound: () => useCompoundCollider({ shapes: [{ type: "sphere", radius: 0.5 }] }),
      Bulk: () =>
        useBulkStaticBoxes({
          positions: new Float32Array([40, 0, 0]),
          halfExtents: new Float32Array([1, 1, 1]),
        }),
    };
    for (const [name, shape] of Object.entries(shapes)) {
      await world.spawn(() => {
        useDynamicBody();
        shape();
      }, name);
    }
    await world.spawn(() => {
      useBoxCollider({ w: 1, h: 1, d: 1 });
      useStaticBody();
    }, "Early");
    const warned = world.messages("warn").filter((text) => text.includes("BODY_WITHOUT_COLLIDER"));
    expect(warned).toEqual(
      __GWEN_DEV__
        ? [expect.stringContaining('actor "Bare"'), expect.stringContaining('actor "Early"')]
        : [],
    );
  });
});

function convexCorners(): Float32Array {
  const { shape } = convex();
  if (shape.type !== "convex") throw new Error("not a convex shape");
  return shape.vertices;
}
