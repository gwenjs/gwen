/**
 * The public box, sphere and capsule composables on the body of their actor: real WASM, real
 * `defineActor` and `defineActorPool`, dev and production.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onReset, useEntityId, useTransform3D } from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { usePhysics3D } from "../../src/composables";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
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

describe("round shapes on the actor body", () => {
  it("shape table", async () => {
    for (const [kind, body] of Object.entries(BODIES)) {
      for (const bodyFirst of body ? [true, false] : [false]) {
        for (const pooled of [false, true]) {
          const world = await openActorWorld();
          let builds = 0;
          const build = world.wasm.physics3d_build_bodies.bind(world.wasm);
          world.wasm.physics3d_build_bodies = (length) => ((builds += 1), build(length));
          const places: number[] = [];
          const seen: unknown[] = [];
          for (const [row, shape] of Object.values(SHAPES).entries()) {
            const setup = () => {
              if (bodyFirst) body?.();
              shape.add(row * 4);
              if (!bodyFirst) body?.();
            };
            const id = await (pooled ? world.reused(setup) : world.spawn(setup));
            seen.push(world.physics.getBodyKind(id));
            places.push(...shape.at.map((x) => row * 4 + x));
          }
          const label = `${kind} bodyFirst=${bodyFirst} pooled=${pooled}`;
          expect([label, seen, builds]).toEqual([
            label,
            Array(4).fill(kind === "none" ? "fixed" : kind),
            4,
          ]);
          const balls = places.map((x) => ballAt(world, x, 2));
          await world.advance(90);
          expect([label, world.rests(balls)]).toEqual([label, places.map(() => true)]);
          await world.close();
        }
      }
    }
  });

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

  it("ids never clash", async () => {
    /** Around x = 12: a convex takes no offset. */
    const cube = new Float32Array(
      [11.5, 12.5].flatMap((x) =>
        [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x, y, z])),
      ),
    );
    for (const bodyFirst of [true, false]) {
      const world = await openActorWorld();
      const round: number[] = [];
      let id: EntityId | undefined;
      const failed = await world
        .spawn(() => {
          const self = useEntityId("test");
          id = self;
          const physics = usePhysics3D();
          const service = (offsetX: number) =>
            physics.addCollider(self, {
              shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
              offsetX,
            });
          if (bodyFirst) {
            useStaticBody();
            service(0);
          }
          round.push(useBoxCollider({ w: 1, h: 1, offsetX: 4 }).colliderId);
          service(8);
          useConvexCollider({ vertices: cube });
          useCompoundCollider({
            shapes: [{ type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5, offsetX: 16 }],
          });
          round.push(useSphereCollider({ radius: 0.5, offsetX: 20 }).colliderId);
          if (!bodyFirst) service(0);
        })
        .then(() => "spawned", codeOf);
      expect(failed).toBe("spawned");
      const heights = await drop(world, [[0], [4], [8], [12], [16], [20]]);
      expect(held(heights)).toEqual(Array(6).fill(true));
      const ids = id === undefined ? [] : idsOf(world, id);
      expect([ids.length, round.every((shape) => ids.includes(shape))]).toEqual([6, true]);
      await world.close();
    }
  });

  it("service shapes", async () => {
    const world = await openActorWorld();
    const unit = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
    const round: number[] = [];
    let id: EntityId | undefined;
    const failed = await world
      .spawn(() => {
        const self = useEntityId("test");
        id = self;
        const physics = usePhysics3D();
        physics.createBody(self, { kind: "dynamic", ...HEAVY });
        // The array index, then the next free one.
        physics.addCollider(self, { shape: unit, colliderId: 1 });
        physics.addCollider(self, { shape: unit, offsetX: 4 });
        round.push(useBoxCollider({ w: 1, h: 1, offsetX: 8 }).colliderId);
        round.push(useBoxCollider({ w: 1, h: 1, offsetX: 12 }).colliderId);
      })
      .then(() => "spawned", codeOf);
    expect(failed).toBe("spawned");
    expect(id === undefined ? undefined : world.physics.getBodyKind(id)).toBe("dynamic");
    expect(held(await drop(world, [[0], [4], [8], [12]]))).toEqual(Array(4).fill(true));
    expect(id === undefined ? [] : idsOf(world, id)).toEqual([0, 1, 2, 3]);
    expect(round).toEqual([0, 3]);
    // Another entity of a factory takes the array index.
    const other = world.engine.createEntity();
    world.physics.createBody(other, { kind: "fixed", initialPosition: { x: 30 } });
    world.physics.addCollider(other, { shape: unit });
    world.physics.addCollider(other, { shape: unit, offsetX: 4 });
    await drop(world, [[30], [34]]);
    expect(idsOf(world, other)).toEqual([0, 1]);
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
