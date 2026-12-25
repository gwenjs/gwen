/**
 * The public box, sphere and capsule composables on the body of their actor: real WASM, real
 * `defineActor` and `defineActorPool`, dev and production.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onReset, useEntityId, useTransform3D } from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;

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
function ballAt(world: World, x: number, y: number, z = 0, vy = 0): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, {
    initialPosition: { x, y, z },
    initialLinearVelocity: { x: 0, y: vy, z: 0 },
  });
  world.physics.addCollider(id, { shape: { type: "sphere", radius: 0.25 } });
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
      useBoxCollider({ w: 80, h: 1, d: 40 });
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
    await cube(5, { mask: 0 }, { y: 3 });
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
