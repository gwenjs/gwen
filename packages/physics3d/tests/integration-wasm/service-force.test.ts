/**
 * The force and torque calls of the 3D service on the real WASM: `applyTorque` answers by body
 * kind, each push holds one physics step, and a pooled actor starts with none.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import type { BodyKind } from "../../src/types/bodies";
import { box, disposeActorWorlds, openActorWorld, useShape } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;

const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100 + 0;

/** A body made by the service at `x`, with a 1 m cube. */
function cube(world: World, x: number, kind: BodyKind = "dynamic"): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind, initialPosition: { x, y: 0, z: 0 } });
  world.physics.addCollider(id, { shape: BOX });
  return id;
}

/** Speed along x, and spin about y and z. */
function motion(world: World, id: EntityId): number[] {
  const spin = world.physics.getAngularVelocity(id);
  return [round(world.velocity(id)?.x), round(spin?.y), round(spin?.z)];
}
const STILL = [0, 0, 0];
const moved = (values: number[]) => values.some((value) => value !== 0);

/** One call of each push on a body at `x`. Only `applyTorque` answers: the others give `true`. */
const PUSHES: readonly ((world: World, id: EntityId, x: number) => boolean)[] = [
  (world, id) => {
    world.physics.addForce(id, { x: 60 });
    return true;
  },
  (world, id) => {
    world.physics.addTorque(id, { y: 1 });
    return true;
  },
  (world, id, x) => {
    world.physics.addForceAtPoint(id, { x: 60 }, { x, y: 0.5, z: 0 });
    return true;
  },
  (world, id) => world.physics.applyTorque(id, { y: 1 }),
];

describe("the force and torque calls of the 3D service", () => {
  it("applyTorque answers by body kind", async () => {
    const world = await openActorWorld(0);
    const dynamic = cube(world, 0);
    const twin = cube(world, 10);
    const kinematic = cube(world, 20, "kinematic");
    const fixed = cube(world, 30, "fixed");
    const turned = cube(world, 40);
    world.physics.setBodyKind(turned, "fixed");
    const none = world.engine.createEntity();
    await world.advance(1);

    world.physics.addTorque(twin, { y: 1 });
    const answers = [dynamic, kinematic, fixed, turned, none].map((id) =>
      world.physics.applyTorque(id, { y: 1 }),
    );
    const spin = (id: EntityId) => round(world.physics.getAngularVelocity(id)?.y);
    const spins = () => [dynamic, kinematic, fixed, turned].map(spin);
    await world.advance(1);
    const first = spins();
    await world.advance(1);
    const turn = spin(twin);

    expect(turn).toBeGreaterThan(0);
    expect({ answers, first, later: spins() }).toEqual({
      answers: [true, true, false, false, false],
      first: [turn, 0, 0, 0],
      later: [turn, 0, 0, 0],
    });
  });

  it("each service push lasts one step", async () => {
    const world = await openActorWorld(0);
    const ids = PUSHES.map((_, i) => cube(world, i * 10));
    await world.advance(1);
    ids.forEach((id, i) => PUSHES[i]?.(world, id, i * 10));
    const all = () => ids.map((id) => motion(world, id));
    const called = all();
    await world.advance(1);
    const stepped = all();
    await world.advance(2);

    expect({ called, moved: stepped.map(moved), later: all() }).toEqual({
      called: PUSHES.map(() => STILL),
      moved: PUSHES.map(() => true),
      later: stepped,
    });
  });

  it("a pooled actor starts with no service push", async () => {
    const world = await openActorWorld(0);
    const seen: { answer: boolean; moved: boolean; next: number[] }[] = [];
    for (const [i, push] of PUSHES.entries()) {
      const x = i * 10;
      let last: (() => void) | undefined;
      const pool = await world.pooled(() => {
        useDynamicBody({ initialPosition: { x, y: 0, z: 0 } });
        useShape(box());
        onUpdate(() => {
          last?.();
          last = undefined;
        });
      });
      const first = pool.acquire();
      await world.advance(1);
      const answer = push(world, first, x);
      await world.advance(1);
      const used = moved(motion(world, first));
      // Not used: called and released in the actor's last update, so no step runs in between.
      last = () => {
        push(world, first, x);
        pool.release(first);
      };
      await world.advance(1);
      const second = pool.acquire();
      await world.advance(3);
      seen.push({ answer, moved: used, next: motion(world, second) });
    }

    expect(seen).toEqual(PUSHES.map(() => ({ answer: true, moved: true, next: STILL })));
  });
});
