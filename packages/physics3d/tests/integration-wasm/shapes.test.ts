/**
 * The public box, sphere and capsule composables on the body of their actor: real WASM, real
 * `defineActor` and `defineActorPool`, dev and production.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { onReset, useEntityId, useTransform3D } from "#gwen/actor";
import { defineCollisions, type BodyCollider, type PhysicsGroup } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useHeightfieldCollider } from "../../src/composables/use-heightfield-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { _bvhWorkerCallbacks, preloadMeshCollider } from "../../src/plugin/bvh";
import type {
  HeightfieldColliderHandle3D,
  MeshColliderHandle3D,
  Physics3DColliderShape,
} from "../../src/types/colliders";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** No link: the two groups stay apart. A collider with no group touches both. */
const Groups = defineCollisions({ ground: [], apart: [] });

/** Each row holds a ball at its `x` offsets: top face at 0.5. The next parts add rows. */
const SHAPES: Record<string, { at: number[]; add: (x: number) => void }> = {
  box: { at: [0], add: (x) => void useBoxCollider({ w: 1, h: 1, offsetX: x }) },
  sphere: { at: [0], add: (x) => void useSphereCollider({ radius: 0.5, offsetX: x }) },
  capsule: {
    at: [0],
    add: (x) => void useCapsuleCollider({ radius: 0.25, height: 0.5, offsetX: x }),
  },
  "two boxes": {
    at: [0, 1.5],
    add: (x) => {
      useBoxCollider({ w: 1, h: 1, offsetX: x });
      useBoxCollider({ w: 1, h: 1, offsetX: x + 1.5 });
    },
  },
};

/** A heavy body that gravity does not move. */
const HEAVY = { gravityScale: 0, mass: 100_000 };
const BODIES = {
  none: undefined,
  fixed: () => void useStaticBody(),
  dynamic: () => void useDynamicBody(HEAVY),
  kinematic: () => void useKinematicBody(),
};

/** A ball of radius 0.25 made by the service, at any place. */
function ballAt(world: World, x: number, y: number, z = 0, vy = 0, group?: PhysicsGroup): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, {
    initialPosition: { x, y, z },
    initialLinearVelocity: { x: 0, y: vy, z: 0 },
  });
  world.physics.addCollider(id, { shape: { type: "sphere", radius: 0.25 }, group });
  return id;
}

/** The height of each ball dropped from 2 at `places`, after `frames`. */
async function drop(world: World, places: readonly (readonly [number, number?])[], frames = 90) {
  const balls = places.map(([x, z = 0]) => ballAt(world, x, 2, z));
  await world.advance(frames);
  return balls.map((ball) => world.y(ball));
}

const held = (heights: readonly number[]) => heights.map((y) => y > 0);

/** The collider ids of `owner` in the contacts that started. */
function idsOf(world: World, owner: EntityId): number[] {
  const ids = world.contacts.flatMap((c) => {
    if (!c.started) return [];
    if (c.entityA === owner) return [c.aColliderId ?? -1];
    return c.entityB === owner ? [c.bColliderId ?? -1] : [];
  });
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** Every row of `shapes`, with three bodies and none, in both orders, spawned and pooled. */
async function table(shapes: typeof SHAPES) {
  const rows = Object.values(shapes);
  for (const [kind, body] of Object.entries(BODIES)) {
    for (const bodyFirst of body ? [true, false] : [false]) {
      for (const pooled of [false, true]) {
        const world = await openActorWorld();
        let builds = 0;
        const build = world.wasm.physics3d_build_bodies.bind(world.wasm);
        world.wasm.physics3d_build_bodies = (length) => ((builds += 1), build(length));
        const places: number[] = [];
        const seen: unknown[] = [];
        for (const [row, shape] of rows.entries()) {
          const setup = () => {
            if (bodyFirst) body?.();
            shape.add(row * 4);
            if (!bodyFirst) body?.();
          };
          const spawned = pooled ? world.reused(setup) : world.spawn(setup);
          // A spawn that throws reads as its code.
          seen.push(await spawned.then((id) => world.physics.getBodyKind(id), codeOf));
          places.push(...shape.at.map((x) => row * 4 + x));
        }
        const label = `${kind} bodyFirst=${bodyFirst} pooled=${pooled}`;
        expect([label, seen, builds]).toEqual([
          label,
          rows.map(() => (kind === "none" ? "fixed" : kind)),
          rows.length,
        ]);
        const balls = places.map((x) => ballAt(world, x, 2));
        await world.advance(90);
        expect([label, world.rests(balls)]).toEqual([label, places.map(() => true)]);
        await world.close();
      }
    }
  }
}

describe("round shapes on the actor body", () => {
  it("shape table", () => table(SHAPES));

  it("lone shape", async () => {
    const world = await openActorWorld();
    let spot = { x: 0, z: 0, turn: 0 };
    let id: EntityId | undefined;
    const pool = await world.pooled(() => {
      const node = useTransform3D();
      const place = () => {
        node.setPosition(spot.x, 0, spot.z);
        node.setRotation(0, Math.sin(spot.turn / 2), 0, Math.cos(spot.turn / 2));
      };
      place();
      onReset(place);
      id = useEntityId("test");
      // Full sizes, `d` left out is `w`, and three offsets: the top face is 1.5 high.
      useBoxCollider({ w: 4, h: 1, offsetX: 1, offsetY: 1, offsetZ: 2 });
    });
    const state = () => {
      const at = id === undefined ? undefined : world.physics.getBodyState(id);
      return [at?.position.x, at?.position.z, Math.round((at?.rotation.y ?? Number.NaN) * 100)];
    };
    const first = pool.acquire();
    await world.advance(1);
    expect([world.physics.getBodyKind(first), state()]).toEqual(["fixed", [0, 0, 0]]);
    const places = [
      [-0.9, 2],
      [2.9, 2],
      [1, 3.9],
      [1, 0.1],
      [3.4, 2],
      [1, 4.4],
    ] as const;
    const heights = await drop(world, places);
    expect(held(heights)).toEqual([true, true, true, true, false, false]);
    expect(heights[0]).toBeGreaterThan(1.5);
    pool.release(first);
    await world.advance(1);
    spot = { x: 20, z: 5, turn: Math.PI / 2 };
    pool.acquire();
    await world.advance(1);
    expect(state()).toEqual([20, 5, 71]);
    // Turned a quarter around Y: the offset along X now points to -Z, the one along Z to +X.
    const turned = [
      [22, 4],
      [23.9, 4],
      [22, 2.2],
      [24.5, 4],
    ] as const;
    expect(held(await drop(world, turned))).toEqual([true, true, true, false]);
  });

  it("handle acts", async () => {
    const world = await openActorWorld();
    const handles: BodyCollider[] = [];
    const id = await world.spawn(() => {
      handles.push(
        useBoxCollider({ w: 1, h: 1, offsetX: 0 }),
        useSphereCollider({ radius: 0.5, offsetX: 4 }),
        useCapsuleCollider({ radius: 0.5, height: 0, offsetX: 8, sensor: true }),
      );
    });
    expect(handles.map((h) => [h.colliderId, h.isSensor])).toEqual([
      [0, false],
      [1, false],
      [2, true],
    ]);
    const first = [0, 4, 8].map((x) => ballAt(world, x, 2));
    await world.advance(90);
    for (const ball of first) world.physics.removeBody(ball);
    expect(idsOf(world, id)).toEqual([0, 1, 2]);
    const named = world.sensed.filter(([owner]) => owner === id).map(([, sensor]) => sensor);
    expect([...new Set(named)].sort()).toEqual([0, 1, 2]);
    const [box, sphere] = handles;
    if (box) box.enabled = false;
    sphere?.setMaterial({ restitution: 1 });
    const balls = [ballAt(world, 0, 2), ballAt(world, 4, 3)];
    const up = await world.rebounds(balls, 90);
    expect([box?.enabled, held(balls.map((b) => world.y(b)))]).toEqual([false, [false, true]]);
    expect(up[1]).toBeGreaterThan(2);
    for (const ball of balls) world.physics.removeBody(ball);
    sphere?.remove();
    expect([sphere?.enabled, held(await drop(world, [[4]]))]).toEqual([false, [false]]);
  });

  it("shapes survive", async () => {
    const world = await openActorWorld();
    let handles: BodyCollider[] = [];
    let body: ReturnType<typeof useStaticBody> | undefined;
    const setup = () => {
      body = useStaticBody();
      handles = [0, 4, 8, 12].map((offsetX) => useBoxCollider({ w: 1, h: 1, offsetX }));
    };
    const pool = await world.pooled(setup);
    const first = pool.acquire();
    expect(handles.map((h) => h.enabled)).toEqual([true, true, true, true]);
    const [, off, bouncy, removed] = handles;
    if (off) off.enabled = false;
    bouncy?.setMaterial({ restitution: 1 });
    removed?.remove();
    const check = async () => {
      expect(handles.map((h) => h.enabled)).toEqual([true, false, true, false]);
      const balls = [0, 4, 8, 12].map((x) => ballAt(world, x, 3));
      const up = await world.rebounds(balls, 90);
      expect(up[2]).toBeGreaterThan(2);
      expect(held(balls.map((b) => world.y(b)))).toEqual([true, false, true, false]);
      for (const ball of balls) world.physics.removeBody(ball);
    };
    body?.disable();
    body?.enable();
    await check();
    pool.release(first);
    await world.advance(1);
    pool.acquire();
    await check();
  });

  it("sensor holds nothing", async () => {
    const world = await openActorWorld();
    const id = await world.spawn(() => {
      useBoxCollider({ w: 1, h: 1, sensor: true });
      useSphereCollider({ radius: 0.5, offsetX: 4, sensor: true });
      useCapsuleCollider({ radius: 0.25, height: 0.5, offsetX: 8, sensor: true });
    });
    const heights = await drop(world, [[0], [4], [8]]);
    const named = world.sensed.filter(([owner]) => owner === id).map(([, sensor]) => sensor);
    expect([held(heights), [...new Set(named)].sort()]).toEqual([
      [false, false, false],
      [0, 1, 2],
    ]);
  });

  it("one way by gravity", async () => {
    for (const gravity of [-10, 10]) {
      const world = await openActorWorld(gravity);
      await world.spawn(() => {
        useBoxCollider({ w: 2, h: 1, oneWay: true });
        useSphereCollider({ radius: 0.5, offsetX: 4, oneWay: true });
        useCapsuleCollider({ radius: 0.5, height: 0.5, offsetX: 8, oneWay: true });
      });
      const side = gravity < 0 ? 1 : -1;
      const resting = [0, 4, 8].map((x) => ballAt(world, x, 2 * side));
      // Thrown from the ground side: it must cross the platform.
      const crossing = [0, 4, 8].map((x) => ballAt(world, x, -2 * side, 0, 9 * side));
      let crossed = crossing.map(() => false);
      for (let frame = 0; frame < 30; frame += 1) {
        await world.advance(1);
        crossed = crossed.map((done, i) => {
          const ball = crossing[i];
          return done || (ball !== undefined && world.y(ball) * side > 0.6);
        });
      }
      expect([gravity, crossed]).toEqual([gravity, [true, true, true]]);
      await world.advance(90);
      expect([gravity, resting.map((b) => world.y(b) * side > 0.5)]).toEqual([
        gravity,
        [true, true, true],
      ]);
      await world.close();
    }
  });

  it("capsule axis", async () => {
    for (const axis of ["x", "z", undefined] as const) {
      for (const when of ["built", "late", "re-enabled"] as const) {
        const world = await openActorWorld();
        const name = `${axis} ${when}`;
        await world.spawn(() => {
          const body = useStaticBody();
          // A read of the id builds the body: the capsule is then added late.
          if (when === "late") void body.bodyId;
          const options = axis === undefined ? {} : { axis };
          useCapsuleCollider({ radius: 0.5, height: 3, oneWay: when === "late", ...options });
          if (when === "re-enabled") {
            void body.bodyId;
            body.disable();
            body.enable();
          }
        });
        const along = await drop(world, [
          [1.2, 0],
          [0, 1.2],
        ]);
        expect([name, held(along)]).toEqual([name, [axis === "x", axis === "z"]]);
        if (when === "late") {
          const below = ballAt(world, 0, -4, 0, 12);
          await world.advance(30);
          expect([name, world.y(below) > 0.5]).toEqual([name, true]);
        }
        await world.close();
      }
    }
  });

  it("body filter default", async () => {
    for (const composable of [useStaticBody, useDynamicBody]) {
      const world = await openActorWorld();
      const body = (filter: { layer?: number; mask?: number }) =>
        void (composable === useStaticBody
          ? useStaticBody(filter)
          : useDynamicBody({ ...HEAVY, ...filter }));
      const box = (offsetX: number, own: { layer?: number; mask?: number } = {}) =>
        void useBoxCollider({ w: 1, h: 1, offsetX, ...own });
      await world.spawn(() => {
        body({ mask: 0 });
        box(0);
        box(4, { mask: 1 });
      });
      await world.spawn(() => {
        body({ layer: 0 });
        box(8);
        box(12, { layer: 1 });
      });
      await world.spawn(() => {
        body({ layer: 1, mask: 1 });
        box(16, { mask: 0 });
        box(20, { layer: 0 });
        box(24);
      });
      const heights = await drop(world, [[0], [4], [8], [12], [16], [20], [24]]);
      expect(held(heights)).toEqual([false, true, false, true, false, false, true]);
      await world.close();
    }
  });

  it("a wider object gives the 3d body no filter", async () => {
    // Variables, not literals: TypeScript lets the extra `mask` through.
    const dynamic = { ...HEAVY, mask: 0 };
    const kinematic = { fixedRotation: true, mask: 0 };
    const bodies = [() => void useDynamicBody(dynamic), () => void useKinematicBody(kinematic)];
    const heights: number[] = [];
    for (const body of bodies) {
      const world = await openActorWorld();
      await world.spawn(() => {
        body();
        useBoxCollider({ w: 1, h: 1 });
      });
      heights.push(...(await drop(world, [[0]])));
      await world.close();
    }
    expect(held(heights)).toEqual([true, true]);
  });

  it("bad shape leaves no body", async () => {
    const bad = [
      () => void useBoxCollider({ w: 1, h: 1, friction: Number.NaN }),
      () => void useSphereCollider({ radius: 0.5, restitution: Number.POSITIVE_INFINITY }),
      () => void useBoxCollider({ w: -1, h: 1 }),
      () => void useSphereCollider({ radius: -1 }),
      () => void useCapsuleCollider({ radius: 0.5, height: -1 }),
    ];
    for (const shape of bad) {
      for (const bodyFirst of [false, true]) {
        const world = await openActorWorld();
        let id: EntityId | undefined;
        const define = world.define(() => {
          id = useEntityId("test");
          if (bodyFirst) useStaticBody();
          shape();
        });
        await world.engine.use(define._plugin);
        const error = thrown(() => world.engine.run(() => define._plugin.spawn()));
        expect([codeOf(error), String(error).includes("body record 0: ")]).toEqual([
          "PHYSICS3D:INVALID_BODY_RECORD",
          true,
        ]);
        expect(id === undefined ? undefined : world.physics.hasBody(id)).toBe(false);
        await world.close();
      }
    }
  });
});

/** The corners of a cube of 1 m around `x`: its hull weighs 1 kg. */
const corners = (x = 0) =>
  new Float32Array(
    [-0.5, 0.5].flatMap((dx) =>
      [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x + dx, y, z])),
    ),
  );
const hull = (x = 0) => useConvexCollider({ vertices: corners(x) });
const UNIT = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const blocks = (...at: number[]) =>
  useCompoundCollider({ shapes: at.map((offsetX) => ({ ...UNIT, offsetX })) });

const HULLS: typeof SHAPES = {
  convex: { at: [0], add: (x) => void hull(x) },
  compound: {
    at: [0, 1.5],
    add: (x) =>
      void useCompoundCollider({
        shapes: [
          { ...UNIT, offsetX: x },
          { type: "capsule", radius: 0.25, halfHeight: 0.25, offsetX: x + 1.5 },
        ],
      }),
  },
};

/** `spawned`, or the code of what the factory threw. */
const outcomeOf = (spawned: Promise<unknown>) => spawned.then(() => "spawned", codeOf);

describe("convex and compound on the actor body", () => {
  it("convex and compound table", () => table(HULLS));

  it("body after them falls", async () => {
    for (const shape of [() => void hull(4), () => void blocks(4)]) {
      const world = await openActorWorld();
      let id: EntityId | undefined;
      await world.spawn(() => {
        id = useEntityId("test");
        useBoxCollider({ w: 1, h: 1 });
        shape();
        useDynamicBody();
      });
      await world.advance(60);
      const own = id ?? world.engine.createEntity();
      expect([world.physics.getBodyKind(own), world.y(own) < -1]).toEqual(["dynamic", true]);
      await world.close();
    }
  });

  it("compound matches shape calls", async () => {
    const shapes = [
      { ...UNIT },
      { type: "sphere", radius: 0.5, offsetX: 4, restitution: 1 },
      { type: "capsule", radius: 0.25, halfHeight: 0.25, offsetX: 8, offsetY: 0.5, friction: 2 },
      { ...UNIT, offsetX: 12, offsetZ: 1, sensor: true },
    ] as const;
    const calls = () => [
      useBoxCollider({ w: 1, h: 1 }).colliderId,
      useSphereCollider({ radius: 0.5, offsetX: 4, restitution: 1 }).colliderId,
      useCapsuleCollider({
        radius: 0.25,
        height: 0.5,
        offsetX: 8,
        offsetY: 0.5,
        friction: 2,
      }).colliderId,
      useBoxCollider({ w: 1, h: 1, offsetX: 12, offsetZ: 1, sensor: true }).colliderId,
    ];
    const compound = () => useCompoundCollider({ shapes: [...shapes] }).colliderIds;
    const measure = async (add: () => readonly number[]) => {
      const world = await openActorWorld();
      let builds = 0;
      const build = world.wasm.physics3d_build_bodies.bind(world.wasm);
      world.wasm.physics3d_build_bodies = (length) => ((builds += 1), build(length));
      let ids: readonly number[] = [];
      let id: EntityId | undefined;
      const outcome = await outcomeOf(
        world.spawn(() => {
          id = useEntityId("test");
          ids = add();
          useDynamicBody(HEAVY);
        }),
      );
      expect(outcome).toBe("spawned");
      const made = builds;
      const own = id ?? world.engine.createEntity();
      const balls = [
        ballAt(world, 0, 2),
        ballAt(world, 4, 3),
        // Thrown along the top of the capsule: its friction slows it.
        ballAt(world, 8, 1.6),
        ballAt(world, 12, 2, 1),
      ];
      world.physics.setLinearVelocity(balls[2] ?? own, { x: 0, y: 0, z: 1 });
      const up = await world.rebounds(balls, 90);
      const rests = balls.map((ball) => world.physics.getBodyState(ball)?.position);
      const named = world.sensed.filter(([owner]) => owner === own).map(([, sensor]) => sensor);
      for (const ball of balls) world.physics.removeBody(ball);
      // The mass and the inertia of the body.
      world.physics.applyImpulse(own, { y: 200_000 });
      world.physics.applyAngularImpulse(own, { y: 100_000 });
      const speed = [world.velocity(own)?.y, world.physics.getAngularVelocity(own)?.y];
      await world.close();
      return {
        ids,
        made,
        rests,
        up,
        named: [...new Set(named)].sort(),
        speed,
      };
    };
    const one = await measure(calls);
    const all = await measure(compound);
    expect([all.ids, all.made, all.named]).toEqual([[0, 1, 2, 3], 1, [0, 1, 2, 3]]);
    expect(all.up[1]).toBeGreaterThan(2);
    expect(all).toEqual(one);
  });

  it("their events and sensors", async () => {
    const world = await openActorWorld();
    let ids: readonly number[] = [];
    let id: EntityId | undefined;
    const outcome = await outcomeOf(
      world.spawn(() => {
        id = useEntityId("test");
        const box = useBoxCollider({ w: 1, h: 1 });
        const solid = hull(4);
        const pair = blocks(8);
        const ghost = useConvexCollider({ vertices: corners(12), sensor: true });
        const ghosts = useCompoundCollider({
          shapes: [{ ...UNIT, offsetX: 16, sensor: true }],
        });
        ids = [box, solid].map((h) => h.colliderId).concat(pair.colliderIds);
        ids = ids.concat(ghost.colliderId, ghosts.colliderIds);
      }),
    );
    expect([outcome, ids]).toEqual(["spawned", [0, 1, 2, 3, 4]]);
    const own = id ?? world.engine.createEntity();
    const heights = await drop(world, [[0], [4], [8], [12], [16]]);
    expect(held(heights)).toEqual([true, true, true, false, false]);
    // A contact names a sensor too.
    expect(idsOf(world, own)).toEqual([0, 1, 2, 3, 4]);
  });

  it("they survive", async () => {
    const world = await openActorWorld();
    let convexes: BodyCollider[] = [];
    let ids: readonly number[] = [];
    let body: ReturnType<typeof useStaticBody> | undefined;
    const pool = await world.pooled(() => {
      body = useStaticBody();
      convexes = [hull(0), hull(4)];
      ids = blocks(8).colliderIds;
    });
    const first = pool.acquire();
    expect([...convexes.map((h) => h.colliderId), ...ids]).toEqual([0, 1, 2]);
    const [off, bouncy] = convexes;
    if (off) off.enabled = false;
    bouncy?.setMaterial({ restitution: 1 });
    const check = async () => {
      const balls = [0, 4, 8].map((x) => ballAt(world, x, 3));
      const up = await world.rebounds(balls, 90);
      expect(up[1]).toBeGreaterThan(2);
      expect(held(balls.map((b) => world.y(b)))).toEqual([false, true, true]);
      for (const ball of balls) world.physics.removeBody(ball);
    };
    await check();
    body?.disable();
    body?.enable();
    await check();
    pool.release(first);
    await world.advance(1);
    pool.acquire();
    await check();
  });

  it("compound remove", async () => {
    for (const body of [useStaticBody, undefined]) {
      const world = await openActorWorld();
      let pair: ReturnType<typeof useCompoundCollider> | undefined;
      let solid: BodyCollider | undefined;
      const outcome = await outcomeOf(
        world.spawn(() => {
          pair = blocks(0, 4);
          body?.();
          solid = hull(8);
          useBoxCollider({ w: 1, h: 1, offsetX: 12 });
        }),
      );
      expect(outcome).toBe("spawned");
      pair?.remove();
      const heights = await drop(world, [[0], [4], [8], [12]]);
      expect(held(heights)).toEqual([false, false, true, true]);
      solid?.remove();
      expect(held(await drop(world, [[8]]))).toEqual([false]);
      await world.close();
    }
  });

  it("compound filter", async () => {
    const world = await openActorWorld();
    const pair = (x: number, own: { layer?: number; mask?: number } = {}) =>
      void useCompoundCollider({
        shapes: [x, x + 2].map((offsetX) => ({ ...UNIT, offsetX })),
        ...own,
      });
    const actor = (filter: { layer?: number; mask?: number }, x: number, own: object) =>
      outcomeOf(
        world.spawn(() => {
          pair(x);
          pair(x + 4, own);
          useStaticBody(filter);
        }),
      );
    expect([
      await actor({ mask: 0 }, 0, { mask: 1 }),
      await actor({ layer: 0 }, 8, { layer: 1 }),
    ]).toEqual(["spawned", "spawned"]);
    const heights = await drop(
      world,
      [0, 2, 4, 6, 8, 10, 12, 14].map((x) => [x] as const),
    );
    expect(held(heights)).toEqual([false, false, true, true, false, false, true, true]);
  });

  it("empty compound", async () => {
    for (const body of [undefined, useStaticBody]) {
      const world = await openActorWorld();
      let ids: readonly number[] | undefined;
      let id: EntityId | undefined;
      const outcome = await outcomeOf(
        world.spawn(() => {
          id = useEntityId("test");
          const empty = useCompoundCollider({ shapes: [] });
          ids = empty.colliderIds;
          empty.remove();
          body?.();
        }),
      );
      expect([outcome, ids]).toEqual(["spawned", []]);
      const own = id ?? world.engine.createEntity();
      expect(world.physics.hasBody(own)).toBe(body !== undefined);
      expect(held(await drop(world, [[0]]))).toEqual([false]);
      await world.close();
    }
  });

  it("refused convex", async () => {
    const clouds = [
      new Float32Array(0),
      new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]),
      new Float32Array(12).fill(Number.NaN),
    ];
    for (const vertices of clouds) {
      for (const body of [undefined, useStaticBody, useDynamicBody]) {
        const world = await openActorWorld();
        const served = world.ball(20);
        const shape = { type: "convex", vertices } as const;
        const code = codeOf(thrown(() => world.physics.addCollider(served, { shape })));
        let id: EntityId | undefined;
        const outcome = await outcomeOf(
          world.spawn(() => {
            id = useEntityId("test");
            useConvexCollider({ vertices });
            body?.();
          }),
        );
        expect([outcome, id && world.physics.hasBody(id)]).toEqual([code, false]);
        await world.close();
      }
    }
  });

  it("convex moves as served", async () => {
    const start = { x: 0, y: 2, z: 0 };
    const spin = { x: 1, y: 2, z: 3 };
    /** 180 frames of the body of `add`, else of the body the service makes with `shape`. */
    const fly = async (shape: Physics3DColliderShape, add?: () => void) => {
      const world = await openActorWorld();
      const ground = world.engine.createEntity();
      world.physics.createBody(ground, { kind: "fixed", initialPosition: { x: 0, y: -1 } });
      world.physics.addCollider(ground, { shape: { ...UNIT, halfX: 10, halfZ: 10 } });
      let id: EntityId | undefined;
      const options = { initialPosition: start, initialAngularVelocity: spin };
      if (add === undefined) {
        id = world.engine.createEntity();
        // The service adds the 1 kg of the shape to `mass`.
        world.physics.createBody(id, { kind: "dynamic", mass: 4, ...options });
        world.physics.addCollider(id, { shape });
      } else {
        await world.spawn(() => {
          id = useEntityId("test");
          add();
          useDynamicBody({ mass: 5, ...options });
        });
      }
      const frames = [];
      for (let frame = 0; frame < 180; frame += 1) {
        await world.advance(1);
        frames.push(world.physics.getBodyState(id ?? ground));
      }
      await world.close();
      return frames;
    };
    const convex = { type: "convex", vertices: corners() } as const;
    const solid = await fly(convex);
    expect(await fly(convex, () => void hull())).toEqual(solid);
    // A shape removed before the build leaves nothing behind.
    const cube = () => useBoxCollider({ w: 1, h: 1 });
    expect(
      await fly(convex, () => {
        hull().remove();
        hull();
      }),
    ).toEqual(solid);
    expect(
      await fly(convex, () => {
        cube().remove();
        hull();
      }),
    ).toEqual(solid);
    expect(
      await fly(UNIT, () => {
        hull().remove();
        cube();
      }),
    ).toEqual(await fly(UNIT));
  });

  it("convex material", async () => {
    const world = await openActorWorld();
    await world.spawn(() => {
      useStaticBody();
      useBoxCollider({ w: 80, h: 1, d: 40, group: Groups.ground });
    });
    const bodies: EntityId[] = [];
    const cube = async (
      lane: number,
      own: Omit<Parameters<typeof useConvexCollider>[0], "vertices">,
      move: { y?: number; vx?: number },
    ) => {
      await world.spawn(() => {
        bodies.push(useEntityId("test"));
        useConvexCollider({ vertices: corners(), ...own });
        useDynamicBody({
          initialPosition: { x: 0, y: move.y ?? 1, z: lane * 4 - 12 },
          initialLinearVelocity: { x: move.vx ?? 0 },
        });
      });
    };
    await cube(0, { friction: 0 }, { vx: 5 });
    await cube(1, { friction: 2 }, { vx: 5 });
    await cube(2, { material: "rubber" }, { y: 3 });
    await cube(3, { material: "rubber", restitution: 0 }, { y: 3 });
    await cube(4, { restitution: 1 }, { y: 3 });
    await cube(5, { group: Groups.apart }, { y: 3 });
    const up = await world.rebounds(bodies, 45);
    const speed = bodies.map((body) => world.velocity(body)?.x ?? 0);
    // Friction 0 keeps the slide that friction 2 brakes.
    expect((speed[0] ?? 0) - (speed[1] ?? 0)).toBeGreaterThan(1);
    const bounced = [(up[2] ?? 0) > 1, (up[3] ?? 0) < 0.5, (up[4] ?? 0) > 2];
    expect(bounced).toEqual([true, true, true]);
    expect(world.y(bodies[5] ?? world.engine.createEntity())).toBeLessThan(0.5);
  });

  it("convex copies vertices", async () => {
    const world = await openActorWorld();
    const buffer = corners();
    await world.spawn(() => {
      useConvexCollider({ vertices: buffer });
      buffer.set(corners(4));
      useConvexCollider({ vertices: buffer });
    });
    expect(held(await drop(world, [[0], [4]]))).toEqual([true, true]);
    const reused = corners(8);
    let body: ReturnType<typeof useStaticBody> | undefined;
    await world.spawn(() => {
      useConvexCollider({ vertices: reused });
      body = useStaticBody();
    });
    reused.set(corners(12));
    body?.disable();
    body?.enable();
    expect(held(await drop(world, [[8], [12]]))).toEqual([true, false]);
  });
});

/** A square 1 m wide with its top at 0.5, centred on `x`, cut in `cells` x `cells`. */
function ground(x = 0, cells = 1) {
  const side = cells + 1;
  const vertices = new Float32Array(side * side * 3);
  for (let row = 0; row < side; row += 1) {
    for (let col = 0; col < side; col += 1) {
      vertices.set([x - 0.5 + col / cells, 0.5, -0.5 + row / cells], (row * side + col) * 3);
    }
  }
  const indices = new Uint32Array(cells * cells * 6);
  for (let row = 0; row < cells; row += 1) {
    for (let col = 0; col < cells; col += 1) {
      const a = row * side + col;
      indices.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], (row * cells + col) * 6);
    }
  }
  return { vertices, indices };
}
/** 512 triangles: built in the worker. */
const BIG = 16;

type Job = { id: number; vertices: Float32Array; indices: Uint32Array };
/** The loads that answer only when the test says so, in the order they started. */
const waiting: (() => void)[] = [];
const fetched = new Set<string>();

/** Runs on the real `build_bvh_buffer`: only the thread and the network are stand-ins. */
function gateLoads(): void {
  vi.stubGlobal("fetch", (url: string) => {
    const first = !fetched.has(url);
    fetched.add(url);
    return new Promise<Response>((resolve) => {
      waiting.push(() => {
        const { vertices, indices } = ground();
        // A "missing" url is a 404 the first time only.
        const missing = first && url.includes("missing");
        resolve(
          missing
            ? new Response(null, { status: 404 })
            : new Response(new Uint8Array(build_bvh_buffer(vertices, indices))),
        );
      });
    });
  });
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage({ id, vertices, indices }: Job): void {
        waiting.push(() => {
          const bvhBytes = build_bvh_buffer(vertices, indices);
          this.onmessage?.({ data: { id, bvhBytes, error: null } });
        });
      }
    },
  );
}

/** Ends the first `count` loads and runs what waits for them. */
async function answer(count = waiting.length): Promise<void> {
  for (const end of waiting.splice(0, count)) end();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** What `ready` has done so far: `"pending"`, `"resolved"` or the code of the rejection. */
function watch(handle: { readonly ready: Promise<void> } | undefined) {
  const seen = { is: handle ? "pending" : "no handle" };
  handle?.ready.then(
    () => (seen.is = "resolved"),
    (error: unknown) => (seen.is = codeOf(error)),
  );
  return seen;
}

type MeshOptions = { sensor?: boolean; friction?: number; layer?: number; mask?: number };
/** The three ways a mesh gets into the world, each around `x`. */
const FORMS = {
  small: (x = 0, options: MeshOptions = {}) => useMeshCollider({ ...ground(x), ...options }),
  big: (x = 0, options: MeshOptions = {}) => useMeshCollider({ ...ground(x, BIG), ...options }),
  url: (x = 0, options: MeshOptions = {}) =>
    useMeshCollider({ __bvhUrl: "/bvh/flat.bin", offsetX: x, ...options }),
};
const SLOW = [FORMS.big, FORMS.url];

/** `rests` of fresh balls at `places`, removed after. */
async function holds(world: World, ...places: number[]) {
  const balls = places.map((x) => ballAt(world, x, 2));
  await world.advance(90);
  const held = world.rests(balls);
  for (const ball of balls) world.physics.removeBody(ball);
  return held;
}

describe("mesh on the actor body", () => {
  beforeAll(() => {
    const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
    initSync({ module: readFileSync(fileURLToPath(wasm)) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
    _bvhWorkerCallbacks.clear();
    waiting.length = 0;
    fetched.clear();
  });

  it("mesh table", () =>
    table({
      mesh: { at: [0], add: (x) => void useMeshCollider({ ...ground(), offsetX: x }) },
    }));

  it("lone meshes", async () => {
    const world = await openActorWorld();
    let ids: number[] = [];
    let id: EntityId | undefined;
    await world.spawn(() => {
      id = useEntityId("test");
      ids = [FORMS.small(0).colliderId, FORMS.small(4).colliderId];
    });
    const own = id ?? world.engine.createEntity();
    expect([world.physics.getBodyKind(own), ids]).toEqual(["fixed", [0, 1]]);
    expect(await holds(world, 0, 4)).toEqual([true, true]);
    // The filter of the body is the default of a mesh declared before or after it.
    for (const bodyFirst of [true, false]) {
      const x = bodyFirst ? 8 : 20;
      await world.spawn(() => {
        if (bodyFirst) useStaticBody({ mask: 0 });
        FORMS.small(x);
        FORMS.small(x + 4, { mask: 1 });
        if (!bodyFirst) useStaticBody({ mask: 0 });
      });
      await world.spawn(() => {
        if (bodyFirst) useStaticBody({ layer: 0 });
        FORMS.small(x + 2);
        FORMS.small(x + 6, { layer: 1 });
        if (!bodyFirst) useStaticBody({ layer: 0 });
      });
      expect(await holds(world, x, x + 2, x + 4, x + 6)).toEqual([false, false, true, true]);
    }
  });

  it("sensor mesh", async () => {
    gateLoads();
    const world = await openActorWorld();
    let meshes: MeshColliderHandle3D[] = [];
    let id: EntityId | undefined;
    await world.spawn(() => {
      id = useEntityId("test");
      meshes = [FORMS.small(0, { sensor: true }), FORMS.url(4, { sensor: true })];
    });
    await answer();
    expect(await holds(world, 0, 4)).toEqual([false, false]);
    const named = world.sensed.filter(([owner]) => owner === id).map(([, sensor]) => sensor);
    expect([...new Set(named)].sort()).toEqual([0, 1]);
    expect(meshes.map((mesh) => mesh.isSensor)).toEqual([true, true]);
  });

  it("two big meshes", async () => {
    gateLoads();
    const world = await openActorWorld();
    const meshes: MeshColliderHandle3D[] = [];
    const first = await world.spawn(() => void meshes.push(FORMS.big(0)));
    await world.spawn(() => void meshes.push(FORMS.big(4)));
    await answer();
    expect(meshes.map((mesh) => [mesh.colliderId, mesh.status])).toEqual([
      [0, "active"],
      [0, "active"],
    ]);
    expect(await holds(world, 0, 4)).toEqual([true, true]);
    world.engine.destroyEntity(first);
    expect(await holds(world, 0, 4)).toEqual([false, true]);
  });

  it("mesh ready", async () => {
    gateLoads();
    const forms = [
      ["small", FORMS.small],
      ["big", FORMS.big],
      ["url", FORMS.url],
    ] as const;
    for (const [name, form] of forms) {
      const world = await openActorWorld();
      let mesh: MeshColliderHandle3D | undefined;
      let atFactory: unknown;
      let ready = { is: "no handle" };
      await world.spawn(() => {
        mesh = form();
        ready = watch(mesh);
        atFactory = mesh.status;
      });
      const late = name === "small" ? "resolved" : "pending";
      const state = name === "small" ? "active" : "loading";
      expect([name, atFactory, mesh?.status, ready.is]).toEqual([name, "loading", state, late]);
      await answer();
      expect([name, mesh?.status, ready.is]).toEqual([name, "active", "resolved"]);
      expect(await holds(world, 0)).toEqual([true]);
      await world.close();
    }
  });

  it("disabled load", async () => {
    gateLoads();
    const handle = (world: World) => world.engine.run(() => preloadMeshCollider("/bvh/flat.bin"));
    for (const oldAfter of [false, true]) {
      for (const form of ["big", "url", "handle"] as const) {
        const world = await openActorWorld();
        const preloaded = form === "handle" ? handle(world) : undefined;
        let body: ReturnType<typeof useStaticBody> | undefined;
        let mesh: MeshColliderHandle3D | undefined;
        let ready = { is: "no handle" };
        await world.spawn(() => {
          body = useStaticBody();
          mesh = preloaded ? useMeshCollider(preloaded) : FORMS[form === "big" ? "big" : "url"]();
          ready = watch(mesh);
        });
        body?.disable();
        if (!oldAfter) await answer();
        const label = `${form} oldAfter=${oldAfter}`;
        expect([label, ready.is]).toEqual([label, "pending"]);
        body?.enable();
        await answer();
        expect([label, ready.is, mesh?.status]).toEqual([label, "resolved", "active"]);
        expect([label, await holds(world, 0)]).toEqual([label, [true]]);
        mesh?.remove();
        // One mesh only: none is left.
        expect([label, await holds(world, 0)]).toEqual([label, [false]]);
        await world.close();
      }
    }
  });

  it("reused slot", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      let ready = { is: "no handle" };
      const first = await world.spawn(() => void (ready = watch(form())));
      world.engine.destroyEntity(first);
      await world.spawn(() => void useBoxCollider({ w: 1, h: 1, offsetX: 8 }));
      await answer();
      expect(ready.is).toBe("PHYSICS3D:BODY_NOT_FOUND");
      expect(await holds(world, 0, 8)).toEqual([false, true]);
      await world.close();
    }
  });

  it("ended load", async () => {
    gateLoads();
    for (const [name, form] of Object.entries(FORMS)) {
      for (const end of ["remove", "abort"] as const) {
        // A small mesh has no load after the build: `remove()` is not one of its cases.
        if (name === "small" && end === "remove") continue;
        const world = await openActorWorld();
        let mesh: MeshColliderHandle3D | undefined;
        let body: ReturnType<typeof useStaticBody> | undefined;
        let ready = { is: "no handle" };
        await world.spawn(() => {
          mesh = form();
          ready = watch(mesh);
          if (end === "abort") mesh.abort();
          body = useStaticBody();
        });
        if (end === "remove") mesh?.remove();
        await answer();
        body?.disable();
        body?.enable();
        await answer();
        const label = `${name} ${end}`;
        expect([label, await holds(world, 0), ready.is]).toEqual([label, [false], "pending"]);
        if (end === "abort") expect([label, mesh?.status]).toEqual([label, "error"]);
        await world.close();
      }
    }
  });

  it("changes during load", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      let body: ReturnType<typeof useStaticBody> | undefined;
      let off: MeshColliderHandle3D | undefined;
      let bouncy: MeshColliderHandle3D | undefined;
      await world.spawn(() => {
        body = useStaticBody();
        off = form(0);
        bouncy = form(4);
        off.enabled = false;
      });
      bouncy?.setMaterial?.({ restitution: 1 });
      await answer();
      const check = async () => {
        const balls = [ballAt(world, 0, 3), ballAt(world, 4, 3)];
        const up = await world.rebounds(balls, 90);
        expect(world.rests(balls)[0]).toBe(false);
        expect(up[1]).toBeGreaterThan(2);
        for (const ball of balls) world.physics.removeBody(ball);
      };
      await check();
      body?.disable();
      body?.enable();
      await answer();
      await check();
      await world.close();
    }
  });

  it("released load", async () => {
    gateLoads();
    for (const form of SLOW) {
      const world = await openActorWorld();
      const pool = await world.pooled(() => {
        useStaticBody();
        form();
      });
      const id = pool.acquire();
      pool.release(id);
      await world.advance(3);
      await answer();
      expect(await holds(world, 0)).toEqual([false]);
      pool.acquire();
      await answer();
      expect(await holds(world, 0)).toEqual([true]);
      await world.close();
    }
  });

  it("rebuilt mesh", async () => {
    gateLoads();
    for (const [name, form] of [
      ["small", FORMS.small],
      ["url", FORMS.url],
    ] as const) {
      for (const inFactory of [true, false]) {
        const world = await openActorWorld();
        const next = ground(4);
        let mesh: MeshColliderHandle3D | undefined;
        let body: ReturnType<typeof useStaticBody> | undefined;
        let done: Promise<void> | undefined;
        const pool = await world.pooled(() => {
          body = useStaticBody();
          mesh = form();
          if (inFactory) done = mesh.rebuild(next.vertices, next.indices);
        });
        const id = pool.acquire();
        await answer();
        if (!inFactory) done = mesh?.rebuild(next.vertices, next.indices);
        await done;
        next.vertices.set(ground(8).vertices);
        const label = `${name} inFactory=${inFactory}`;
        const check = async (step: string) => {
          await answer();
          const at = `${label} ${step}`;
          expect([at, await holds(world, 0, 4, 8)]).toEqual([at, [false, true, false]]);
        };
        await check("rebuilt");
        body?.disable();
        body?.enable();
        await check("enabled");
        pool.release(id);
        await world.advance(1);
        pool.acquire();
        await check("reused");
        const empty = mesh?.rebuild(new Float32Array(0), new Uint32Array(0));
        expect(await empty?.then(() => "resolved", codeOf)).toBe("PHYSICS3D:MESH_REBUILD_FAILED");
        body?.disable();
        body?.enable();
        await check("after a refused rebuild");
        // A rebuild keeps what the mesh was told.
        if (mesh) mesh.enabled = false;
        const again = ground(4);
        await mesh?.rebuild(again.vertices, again.indices);
        expect([label, mesh?.enabled, await holds(world, 4)]).toEqual([label, false, [false]]);
        await world.close();
      }
    }
    const world = await openActorWorld();
    let mesh: MeshColliderHandle3D | undefined;
    await world.spawn(() => {
      mesh = FORMS.small();
      useStaticBody({ mask: 0 });
    });
    const next = ground(4);
    await mesh?.rebuild(next.vertices, next.indices);
    mesh?.setMaterial({ restitution: 1 });
    expect(await holds(world, 4)).toEqual([false]);
    // The arrays of the first call are copied too.
    const given = ground(8);
    let body: ReturnType<typeof useStaticBody> | undefined;
    await world.spawn(() => {
      useMeshCollider(given);
      body = useStaticBody();
    });
    given.vertices.set(ground(12).vertices);
    body?.disable();
    body?.enable();
    expect(await holds(world, 8, 12)).toEqual([true, false]);
  });

  it("failed fetch", async () => {
    gateLoads();
    for (const form of ["url", "handle"] as const) {
      const world = await openActorWorld();
      const url = `/bvh/missing-${form}.bin`;
      const preloaded =
        form === "handle" ? world.engine.run(() => preloadMeshCollider(url)) : undefined;
      let body: ReturnType<typeof useStaticBody> | undefined;
      let mesh: MeshColliderHandle3D | undefined;
      let ready = { is: "no handle" };
      // The handle fetches first: its 404 leaves the cache before the collider asks.
      if (preloaded) {
        fetched.delete(url);
        await answer();
      }
      await world.spawn(() => {
        body = useStaticBody();
        mesh = preloaded ? useMeshCollider(preloaded) : useMeshCollider({ __bvhUrl: url });
        ready = watch(mesh);
      });
      await answer();
      const failed = "PHYSICS3D:BVH_LOAD_FAILED";
      expect([form, ready.is, mesh?.status]).toEqual([form, failed, "error"]);
      body?.disable();
      body?.enable();
      expect([form, mesh?.status]).toEqual([form, "loading"]);
      await answer();
      expect([form, ready.is, mesh?.status]).toEqual([form, failed, "active"]);
      expect(await holds(world, 0)).toEqual([true]);
      await world.close();
    }
  });
});

/** Four equal samples: a flat 1 m x 1 m field at the body, `top` high. */
const flat = (top: number) => new Float32Array(4).fill(top);
type Filter = { layer?: number; mask?: number };
const field = (top = 0.5, own: Filter & { group?: PhysicsGroup } = {}) =>
  useHeightfieldCollider({ heights: flat(top), rows: 2, cols: 2, ...own });

/** Puts the node of the actor at `x`: its body starts there. */
const nodeAt = (x: number) => useTransform3D().setPosition(x, 0, 0);

/** Where a ball dropped from 3 on `x` is after 90 frames: on a field, its `top` + 0.25. */
async function landing(world: World, x = 0, group?: PhysicsGroup) {
  const ball = ballAt(world, x, 3, 0, 0, group);
  await world.advance(90);
  const y = world.y(ball);
  world.physics.removeBody(ball);
  return y;
}

/** The highest upward speed of a ball dropped from 3 on the field. */
async function bounce(world: World) {
  const ball = ballAt(world, 0, 3);
  const [up = 0] = await world.rebounds([ball], 90);
  world.physics.removeBody(ball);
  return up;
}

describe("heightfield on the actor body", () => {
  it("heightfield table", () => table({ heightfield: { at: [0], add: () => void field() } }));

  it("every shape survives", async () => {
    const world = await openActorWorld();
    let body: ReturnType<typeof useStaticBody> | undefined;
    await world.spawn(() => {
      body = useStaticBody();
      field();
      useBoxCollider({ w: 1, h: 1, offsetX: 4 });
      useSphereCollider({ radius: 0.5, offsetX: 8 });
      useCapsuleCollider({ radius: 0.25, height: 0.5, offsetX: 12 });
      hull(16);
      blocks(20);
      useMeshCollider(ground(24));
    });
    body?.disable();
    body?.enable();
    const all = [0, 4, 8, 12, 16, 20, 24];
    expect(await holds(world, ...all)).toEqual(all.map(() => true));
  });

  it("heightfield shares the body", async () => {
    const world = await openActorWorld();
    let handles: BodyCollider[] = [];
    const id = await world.spawn(() => {
      const box = useBoxCollider({ w: 1, h: 1, offsetX: 4 });
      const top = field();
      useStaticBody();
      handles = [box, top, field(0.25)];
    });
    expect(handles.map((h) => [h.colliderId, h.isSensor, h.enabled])).toEqual([
      [0, false, true],
      [1, false, true],
      [2, false, true],
    ]);
    expect(await holds(world, 0, 4)).toEqual([true, true]);
    expect(idsOf(world, id)).toEqual([0, 1]);
    const [, top, low] = handles;
    if (top) top.enabled = false;
    expect([top?.enabled, await landing(world)]).toEqual([false, 0.5]);
    if (top) top.enabled = true;
    top?.setMaterial({ restitution: 1 });
    expect(await bounce(world)).toBeGreaterThan(2);
    top?.remove();
    expect([top?.enabled, await landing(world)]).toEqual([false, 0.5]);
    low?.remove();
    expect(await landing(world)).toBeLessThan(0);
  });

  it("heightfield filter", async () => {
    const world = await openActorWorld();
    const cases: [body: Filter, own: Filter][] = [
      [{ mask: 0 }, {}],
      [{ mask: 0 }, { mask: 1 }],
      [{ layer: 0 }, {}],
      [{ layer: 0 }, { layer: 1 }],
      [{ layer: 1, mask: 1 }, { mask: 0 }],
    ];
    for (const [i, [body, own]] of cases.entries()) {
      await world.spawn(() => {
        nodeAt(i * 4);
        useStaticBody(body);
        field(0.5, own);
      });
    }
    const heights = await drop(
      world,
      cases.map((_, i) => [i * 4] as const),
    );
    expect(held(heights)).toEqual([false, true, false, true, false]);
  });

  it("heightfield update", async () => {
    const world = await openActorWorld();
    const given = flat(0.25);
    await world.spawn(() => {
      nodeAt(12);
      const body = useStaticBody();
      useHeightfieldCollider({ heights: given, rows: 2, cols: 2 });
      given.fill(9);
      void body.bodyId;
      body.disable();
      body.enable();
    });
    expect(await landing(world, 12)).toBe(0.5);
    const filtered: HeightfieldColliderHandle3D[] = [];
    for (const [x, body, own] of [
      [4, { mask: 0 }, {}],
      [8, {}, { group: Groups.ground }],
    ] as const) {
      await world.spawn(() => {
        nodeAt(x);
        useStaticBody(body);
        filtered.push(field(0.5, own));
      });
    }
    let handle: HeightfieldColliderHandle3D | undefined;
    let body: ReturnType<typeof useStaticBody> | undefined;
    const pool = await world.pooled(() => {
      body = useStaticBody();
      useBoxCollider({ w: 1, h: 1, offsetX: 16 });
      handle = field(0.25);
      const inFactory = flat(0.75);
      handle.update(inFactory);
      inFactory.fill(9);
    });
    const id = pool.acquire();
    const update = (top: number) => {
      const next = flat(top);
      handle?.update(next);
      next.fill(9);
    };
    expect([handle?.colliderId, await landing(world)]).toEqual([1, 1]);
    update(1.25);
    for (const other of filtered) other.update(flat(0.5));
    const fell = [await landing(world, 4), await landing(world, 8, Groups.apart)];
    expect(fell.map((y) => y < 0)).toEqual([true, true]);
    const before = world.contacts.length;
    expect(await landing(world)).toBe(1.5);
    expect(world.contacts.slice(before).flatMap((c) => [c.aColliderId, c.bColliderId])).toContain(
      1,
    );
    if (handle) handle.enabled = false;
    update(1.25);
    expect([handle?.enabled, (await landing(world)) < 0]).toEqual([false, true]);
    if (handle) handle.enabled = true;
    handle?.setMaterial({ restitution: 1 });
    update(1.25);
    expect(await bounce(world)).toBeGreaterThan(2);
    body?.disable();
    body?.enable();
    expect(await bounce(world)).toBeGreaterThan(2);
    handle?.setMaterial({ restitution: 0 });
    pool.release(id);
    await world.advance(1);
    pool.acquire();
    expect(await landing(world)).toBe(1.5);
    body?.disable();
    update(1.75);
    body?.enable();
    expect(await landing(world)).toBe(2);
    handle?.remove();
    update(0.75);
    expect([handle?.enabled, (await landing(world)) < 0]).toEqual([false, true]);
    body?.disable();
    body?.enable();
    expect(await landing(world)).toBeLessThan(0);
  });

  it("heightfield bad update", async () => {
    const world = await openActorWorld();
    let handle: HeightfieldColliderHandle3D | undefined;
    let body: ReturnType<typeof useStaticBody> | undefined;
    const pool = await world.pooled(() => {
      body = useStaticBody();
      useBoxCollider({ w: 1, h: 1, offsetX: 4 });
      handle = field(0.75);
    });
    const id = pool.acquire();
    const update = (heights: Float32Array) => codeOf(thrown(() => handle?.update(heights)));
    const short = () => update(new Float32Array(3));
    const enable = (on: boolean) => {
      if (handle) handle.enabled = on;
    };
    const rebuild = () => {
      body?.disable();
      body?.enable();
    };
    expect([short(), handle?.enabled]).toEqual(["PHYSICS3D:INVALID_SHAPE", true]);
    expect(await landing(world)).toBeLessThan(0);
    enable(false);
    handle?.setMaterial({ restitution: 1 });
    expect(handle?.enabled).toBe(false);
    handle?.update(flat(1.25));
    expect(await landing(world)).toBeLessThan(0);
    enable(true);
    expect(await bounce(world)).toBeGreaterThan(2);
    expect(update(flat(Number.NaN))).toBe("PHYSICS3D:INVALID_COLLIDER");
    pool.release(id);
    await world.advance(1);
    pool.acquire();
    enable(true);
    handle?.setMaterial({ restitution: 0 });
    expect(await landing(world)).toBeLessThan(0);
    rebuild();
    expect([handle?.enabled, await landing(world)]).toEqual([true, 1.5]);
    // While the body is off, the next build refuses the heights: a good update repairs it.
    body?.disable();
    handle?.update(new Float32Array(3));
    expect(codeOf(thrown(() => body?.enable()))).toBe("PHYSICS3D:INVALID_SHAPE");
    handle?.update(flat(1.25));
    rebuild();
    expect([await landing(world), await holds(world, 4)]).toEqual([1.5, [true]]);
    short();
    handle?.remove();
    handle?.update(flat(1.25));
    expect([handle?.enabled, (await landing(world)) < 0]).toEqual([false, true]);
    rebuild();
    expect(await landing(world)).toBeLessThan(0);
    let gone: HeightfieldColliderHandle3D | undefined;
    world.engine.destroyEntity(await world.spawn(() => void (gone = field())));
    expect(codeOf(thrown(() => gone?.update(flat(1))))).toBe("PHYSICS3D:STALE_ENTITY");
  });

  it("heightfield material and scales", async () => {
    const world = await openActorWorld();
    const wide = { rows: 2, cols: 2, scaleX: 20, scaleY: 2, scaleZ: 4 };
    const cubes: EntityId[] = [];
    for (const [x, friction] of [
      [0, 0],
      [40, 2],
    ] as const) {
      await world.spawn(() => {
        nodeAt(x);
        useHeightfieldCollider({ heights: flat(0.25), friction, ...wide });
      });
      // A cube that slides on the field.
      await world.spawn(() => {
        cubes.push(useEntityId("test"));
        useConvexCollider({ vertices: corners(), friction: 0 });
        useDynamicBody({ initialPosition: { x, y: 1.1 }, initialLinearVelocity: { x: 5 } });
      });
    }
    await world.advance(45);
    const [slid = 0, braked = 0] = cubes.map((cube) => world.velocity(cube)?.x ?? 0);
    expect(slid - braked).toBeGreaterThan(1);
    // `scaleY` doubles the height, `scaleX` and `scaleZ` widen the field. Each is 1 left out.
    await world.spawn(() => {
      nodeAt(80);
      field();
    });
    const places = [[-9, 1.5], [80], [80.9]] as const;
    expect(held(await drop(world, places))).toEqual([true, true, false]);
    await world.spawn(() => {
      nodeAt(120);
      useHeightfieldCollider({ heights: flat(0.5), rows: 2, cols: 2, restitution: 1 });
    });
    const [up = 0] = await world.rebounds([ballAt(world, 120, 3)], 90);
    expect(up).toBeGreaterThan(2);
  });

  it("heightfield refused at build", async () => {
    const bad: [shape: () => void, code: string][] = [
      [
        () => void useHeightfieldCollider({ heights: flat(0), rows: 1, cols: 4 }),
        "PHYSICS3D:INVALID_SHAPE",
      ],
      [() => field().update(new Float32Array(3)), "PHYSICS3D:INVALID_SHAPE"],
      [() => field().update(flat(Number.NaN)), "PHYSICS3D:INVALID_COLLIDER"],
    ];
    for (const [shape, code] of bad) {
      for (const bodyFirst of [false, true]) {
        const world = await openActorWorld();
        let id: EntityId | undefined;
        const outcome = await outcomeOf(
          world.spawn(() => {
            id = useEntityId("test");
            if (bodyFirst) useStaticBody();
            shape();
            if (!bodyFirst) useStaticBody();
          }),
        );
        const hasBody = id === undefined ? undefined : world.physics.hasBody(id);
        expect([bodyFirst, outcome, hasBody]).toEqual([bodyFirst, code, false]);
        await world.close();
      }
    }
  });
});
