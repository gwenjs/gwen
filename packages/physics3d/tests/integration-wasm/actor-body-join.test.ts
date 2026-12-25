/**
 * The record of the actor body next to the service: a body the service made, the collider ids of
 * both, the move of a lone body and the capsule axis. Real WASM, dev and production.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onReset, useEntityId, useTransform3D } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import { usePhysics3D } from "../../src/composables";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import {
  box,
  codeOf,
  disposeActorWorlds,
  openActorWorld,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** A heavy body that gravity does not move. */
const HEAVY = { gravityScale: 0, mass: 100_000 };
const UNIT = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;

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

/** True for each place where a ball dropped from 2 is still above the ground after 90 frames. */
async function held(world: World, places: readonly (readonly [number, number?])[]) {
  const balls = places.map(([x, z = 0]) => ballAt(world, x, 2, z));
  await world.advance(90);
  return balls.map((ball) => world.y(ball) > 0);
}

/** Spawns an actor whose factory is `setup`: its id, and `"spawned"` or the code of the failure. */
async function spawned(world: World, setup: (self: EntityId) => void) {
  let id: EntityId | undefined;
  const outcome = await world
    .spawn(() => {
      id = useEntityId("test");
      setup(id);
    })
    .then(() => "spawned", codeOf);
  return { id, outcome };
}

/** The collider ids of `owner` in the contacts that started. */
function idsOf(world: World, owner: EntityId | undefined): number[] {
  const ids = world.contacts.flatMap((c) => {
    if (!c.started) return [];
    if (c.entityA === owner) return [c.aColliderId ?? -1];
    return c.entityB === owner ? [c.bColliderId ?? -1] : [];
  });
  return [...new Set(ids)].sort((a, b) => a - b);
}

describe("the actor body next to the service", () => {
  it("lone body moves", async () => {
    const world = await openActorWorld();
    let spot = { x: 0, z: 0, turn: 0 };
    let id: EntityId | undefined;
    const placed = (setup: (self: EntityId) => void) => () => {
      const node = useTransform3D();
      const place = () => {
        node.setPosition(spot.x, 0, spot.z);
        node.setRotation(0, Math.sin(spot.turn / 2), 0, Math.cos(spot.turn / 2));
      };
      place();
      onReset(place);
      id = useEntityId("test");
      setup(id);
    };
    const state = (of: EntityId | undefined) => {
      const at = of === undefined ? undefined : world.physics.getBodyState(of);
      return [at?.position.x, at?.position.z, Math.round((at?.rotation.y ?? Number.NaN) * 100)];
    };
    const reuse = async (pool: Awaited<ReturnType<World["pooled"]>>) => {
      spot = { x: 0, z: 0, turn: 0 };
      const first = pool.acquire();
      await world.advance(1);
      pool.release(first);
      await world.advance(1);
      spot = { x: 20, z: 5, turn: Math.PI / 2 };
      pool.acquire();
      await world.advance(1);
      return state(id);
    };

    const lone = await world.pooled(placed(() => void useShape(box())));
    expect(await reuse(lone)).toEqual([20, 5, 71]);
    expect(await held(world, [[20, 5]])).toEqual([true]);

    // A body of `createBody` is not the record's to move.
    const served = await world.pooled(
      placed((self) => {
        usePhysics3D().createBody(self, { kind: "fixed", initialPosition: { x: 7 } });
        useShape(box());
      }),
    );
    expect(await reuse(served)).toEqual([7, 0, 0]);
  });

  it("start position places the node", async () => {
    // A kinematic body writes no node: the one made for it must be at its start position.
    for (const shapeFirst of [false, true]) {
      const world = await openActorWorld();
      let id: EntityId | undefined;
      await world.spawn(() => {
        id = useEntityId("test");
        if (shapeFirst) useShape(box());
        useKinematicBody({ initialPosition: { x: 5, y: 1, z: 2 } });
      });
      const reader = world.engine.inject("transform:3d");
      const ref = id === undefined ? undefined : reader.track(id);
      await world.advance(3);
      const node = {
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      };
      const read = ref !== undefined && reader.read(ref, node);
      expect([shapeFirst, read, node.x, node.y, node.z]).toEqual([shapeFirst, true, 5, 1, 2]);
      await world.close();
    }
  });

  it("service body joined", async () => {
    const world = await openActorWorld();
    const { id, outcome } = await spawned(world, (self) => {
      usePhysics3D().createBody(self, { kind: "dynamic", ...HEAVY });
      useShape(box());
    });
    expect(outcome).toBe("spawned");
    expect(id === undefined ? undefined : world.physics.getBodyKind(id)).toBe("dynamic");
    expect(await held(world, [[0]])).toEqual([true]);

    const both = await spawned(world, (self) => {
      usePhysics3D().createBody(self);
      useBody("fixed");
    });
    expect(both.outcome).toBe("PHYSICS3D:BODY_ALREADY_EXISTS");
  });

  it("shape skips held ids", async () => {
    for (const body of ["composable", "createBody"] as const) {
      const world = await openActorWorld();
      const taken: number[] = [];
      const { id, outcome } = await spawned(world, (self) => {
        const physics = usePhysics3D();
        if (body === "composable") useBody("fixed");
        else physics.createBody(self, { kind: "fixed" });
        physics.addCollider(self, { shape: UNIT });
        taken.push(useShape(box(4)).colliderId, useShape(box(8)).colliderId);
      });
      expect([body, outcome, taken]).toEqual([body, "spawned", [1, 2]]);
      expect(await held(world, [[0], [4], [8]])).toEqual([true, true, true]);
      expect(idsOf(world, id)).toEqual([0, 1, 2]);
      await world.close();
    }

    // The index of the service collider stays empty when the body is built again.
    const world = await openActorWorld();
    let record: ReturnType<typeof useRecord> | undefined;
    const { id, outcome } = await spawned(world, (self) => {
      record = useBody("fixed");
      usePhysics3D().addCollider(self, { shape: UNIT });
      useShape(box(4));
    });
    expect(outcome).toBe("spawned");
    record?.disable();
    record?.enable();
    expect(await held(world, [[0], [4]])).toEqual([false, true]);
    expect(idsOf(world, id)).toEqual([1]);
  });

  it("service default id", async () => {
    const world = await openActorWorld();
    const { id, outcome } = await spawned(world, (self) => {
      useBody("fixed");
      const gone = useShape(box());
      useShape(box(4));
      gone.remove();
      // One collider, of id 1: the array index is held.
      usePhysics3D().addCollider(self, { shape: UNIT, offsetX: 8 });
    });
    expect(outcome).toBe("spawned");
    expect(await held(world, [[4], [8]])).toEqual([true, true]);
    expect(idsOf(world, id)).toEqual([1, 2]);

    const other = world.engine.createEntity();
    world.physics.createBody(other, { kind: "fixed", initialPosition: { x: 30 } });
    world.physics.addCollider(other, { shape: UNIT });
    world.physics.addCollider(other, { shape: UNIT, offsetX: 4 });
    await held(world, [[30], [34]]);
    expect(idsOf(world, other)).toEqual([0, 1]);
  });

  it("counter past indices", async () => {
    // Around x = 8: a convex takes no offset.
    const corners = new Float32Array(
      [7.5, 8.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x, y, z]))),
    );
    const world = await openActorWorld();
    const ids: number[] = [];
    const { id, outcome } = await spawned(world, () => {
      useBody("fixed");
      useShape(box());
      useShape(box(4));
      ids.push(useConvexCollider({ vertices: corners }).colliderId);
      ids.push(...useCompoundCollider({ shapes: [{ ...UNIT, offsetX: 12 }] }).colliderIds);
    });
    expect([outcome, ids]).toEqual(["spawned", [65536, 65537]]);
    expect(await held(world, [[0], [4], [8], [12]])).toEqual([true, true, true, true]);
    expect(idsOf(world, id)).toEqual([0, 1, 65536, 65537]);
  });

  it("record capsule axis", async () => {
    for (const axis of ["x", "z"] as const) {
      for (const when of ["built", "late", "late one-way"] as const) {
        const world = await openActorWorld();
        const name = `${axis} ${when}`;
        await world.spawn(() => {
          useBody("fixed");
          if (when !== "built") useRecord().build();
          const shape = { type: "capsule", radius: 0.5, halfHeight: 1.5 } as const;
          useShape({ shape, axis, oneWay: when === "late one-way" });
        });
        const along = await held(world, [
          [1.2, 0],
          [0, 1.2],
        ]);
        expect([name, along]).toEqual([name, [axis === "x", axis === "z"]]);
        if (when === "late one-way") {
          const below = ballAt(world, 0, -4, 0, 12);
          await world.advance(30);
          expect([name, world.y(below) > 0.5]).toEqual([name, true]);
        }
        await world.close();
      }
    }
  });
});
