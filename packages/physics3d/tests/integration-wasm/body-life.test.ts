/**
 * A pooled 3D actor keeps its body, and nothing of the first life reaches the second: real WASM,
 * real `defineActorPool`, dev and production.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { onReset, useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import { usePhysics3D } from "../../src/composables";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import type {
  DynamicBodyHandle,
  KinematicBodyHandle,
  StaticBodyHandle,
} from "../../src/types/bodies";
import type { CharacterControllerHandle } from "../../src/types/joints";
import {
  box,
  codeOf,
  disposeActorWorlds,
  openActorWorld,
  useRecord,
  useShape,
} from "../support/actor-world";

afterEach(disposeActorWorlds);
afterEach(() => vi.unstubAllGlobals());

const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const HEAVY = { gravityScale: 0, mass: 100_000 };
const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 10) / 10 + 0;

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** Position, linear and angular velocity, and rotation `w`, as the service reads them. */
function stateOf(world: World, id: EntityId) {
  const state = world.physics.getBodyState(id);
  const p = state?.position;
  const v = state?.linearVelocity;
  const a = state?.angularVelocity;
  return [p?.x, p?.y, p?.z, v?.x, v?.y, v?.z, a?.x, a?.y, a?.z, state?.rotation.w].map(round);
}
/** At rest at `x`, `y` 0, not turned. */
const still = (x: number) => [x, 0, 0, 0, 0, 0, 0, 0, 0, 1];

describe("a pooled 3D body", () => {
  it("keeps the body", async () => {
    for (const shaped of [false, true]) {
      const world = await openActorWorld();
      const { physics } = world;
      const anchor = world.engine.createEntity();
      physics.createBody(anchor, { kind: "fixed" });
      const wall = world.engine.createEntity();
      physics.createBody(wall, { kind: "fixed", initialPosition: { x: 13, y: 0, z: 0 } });
      // Long on Z: with no shape of its own, the walker is swept at its one collider, at z 4.
      physics.addCollider(wall, { shape: { ...BOX, halfZ: 5 } });
      const made: number[] = [0, 0];
      const build = world.wasm.physics3d_build_bodies.bind(world.wasm);
      const add = world.wasm.physics3d_add_body.bind(world.wasm);
      world.wasm.physics3d_build_bodies = (length) => {
        made[0] = (made[0] ?? 0) + 1;
        return build(length);
      };
      world.wasm.physics3d_add_body = (...args) => {
        made[1] = (made[1] ?? 0) + 1;
        return add(...args);
      };

      let controller: CharacterControllerHandle | undefined;
      let hung: Awaited<ReturnType<typeof world.pooled>>;
      let walker: Awaited<ReturnType<typeof world.pooled>>;
      try {
        hung = await world.pooled(() => {
          useDynamicBody();
          if (shaped) useShape(box());
          usePhysics3D().addFixedJoint({ bodyA: anchor, bodyB: useEntityId() });
        });
        walker = await world.pooled(() => {
          const node = useTransform3D();
          node.setPosition(10, 0, 0);
          onReset(() => node.setPosition(10, 0, 0));
          useKinematicBody();
          if (shaped) useShape(box());
          const self = useEntityId();
          usePhysics3D().addCollider(self, { shape: BOX, offsetZ: 4, colliderId: 7 });
          controller = usePhysics3D().addCharacterController(self);
        });
        for (const pool of [hung, walker]) pool.release(pool.acquire());
      } catch (error: unknown) {
        expect(codeOf(error)).toBe("spawned");
        return;
      }
      await world.advance(1);
      const hanging = hung.acquire();
      const walking = walker.acquire();
      const lives = [...made];
      const ball = world.ball(10);
      physics.setBodyState(ball, { position: { z: 4 } });
      await world.advance(60);
      expect(round(world.y(hanging))).toBe(0);
      expect(physics.getBodyState(ball)?.position.y).toBeCloseTo(0.75, 1);
      for (let frame = 0; frame < 60; frame += 1) {
        controller?.move({ x: 5, y: 0, z: 0 }, 1 / 60);
        await world.advance(1);
      }
      const x = physics.getBodyState(walking)?.position.x ?? 0;
      expect([x > 11, x < 12.1]).toEqual([true, true]);
      expect(lives).toEqual([2, 0]);
    }
  });

  it("no leak", async () => {
    const world = await openActorWorld(0);
    const bodies: DynamicBodyHandle[] = [];
    // Run in the actor's update of its last frame: no frame is left to flush what it gives.
    let last: (() => void) | undefined;
    const lastUpdate = () =>
      onUpdate(() => {
        last?.();
        last = undefined;
      });
    let dynamic: Awaited<ReturnType<typeof world.pooled>>;
    let id: EntityId;
    try {
      dynamic = await world.pooled(() => {
        bodies.push(useDynamicBody());
        useShape(box());
        lastUpdate();
      });
      id = dynamic.acquire();
    } catch (error: unknown) {
      expect(codeOf(error)).toBe("spawned");
      return;
    }
    const body = bodies[0];
    body?.setVelocity(3, 0, 0);
    body?.applyImpulse(0, 5, 0);
    world.physics.applyAngularImpulse(id, { y: 1 });
    await world.advance(5);
    last = () => {
      body?.applyImpulse(0, 0, 5);
      body?.setVelocity(0, 0, 3);
      body?.applyForce(600, 0, 0);
      body?.applyTorque(0, 6, 0);
      dynamic.release(id);
    };
    await world.advance(1);
    // Given by a released actor.
    body?.applyForce(600, 0, 0);
    body?.applyImpulse(0, 0, 5);
    body?.setVelocity(0, 0, 3);
    await world.advance(1);
    dynamic.acquire();
    await world.advance(5);
    expect(stateOf(world, id)).toEqual(still(0));

    const movers: KinematicBodyHandle[] = [];
    const mover = await world.pooled(() => {
      movers.push(useKinematicBody());
      useShape(box());
      lastUpdate();
    });
    const moved = mover.acquire();
    movers[0]?.setVelocity(3, 0, 0);
    movers[0]?.setAngularVelocity(0, 2, 0);
    await world.advance(10);
    last = () => {
      movers[0]?.moveTo(9, 9, 9, 0, 1, 0, 0);
      mover.release(moved);
    };
    await world.advance(2);
    // Given by a released actor.
    movers[0]?.setVelocity(3, 0, 0);
    movers[0]?.setAngularVelocity(0, 2, 0);
    await world.advance(1);
    mover.acquire();
    await world.advance(5);
    expect(stateOf(world, moved)).toEqual(still(0));

    // A body that slept falls again.
    const falling = await openActorWorld();
    const sleeper = await falling.pooled(() => {
      useDynamicBody();
      useShape(box());
    });
    const slept = sleeper.acquire();
    falling.physics.setBodySleeping(slept, true);
    sleeper.release(slept);
    await falling.advance(1);
    sleeper.acquire();
    await falling.advance(30);
    expect(falling.y(slept)).toBeLessThan(-0.5);

    // No contact and no sensor event of the first life.
    const events = await openActorWorld(0);
    const named: EntityId[] = [];
    events.engine.hooks.hook("physics:collision", (list) => {
      for (const contact of list) named.push(contact.entityA, contact.entityB);
    });
    events.engine.hooks.hook("physics:sensor:changed", (owner) => void named.push(owner));
    const touched = await events.pooled(() => {
      const node = useTransform3D();
      onReset(() => node.setPosition(40, 0, 0));
      useDynamicBody(HEAVY);
      useShape(box());
      useShape({ ...box(), offsetY: 0.5, isSensor: true });
    });
    const actor = touched.acquire();
    events.ball(0, 0.7);
    await events.advance(30);
    expect(named).toContain(actor);
    touched.release(actor);
    await events.advance(2);
    named.length = 0;
    touched.acquire();
    await events.advance(30);
    expect(named).not.toContain(actor);
  });

  it("changes reach it", async () => {
    const world = await openActorWorld();
    const shapes: ReturnType<typeof useShape>[] = [];
    let record: ReturnType<typeof useRecord> | undefined;
    let body: StaticBodyHandle | undefined;
    let pool: Awaited<ReturnType<typeof world.pooled>>;
    let id: EntityId;
    try {
      pool = await world.pooled(() => {
        body = useStaticBody();
        record = useRecord();
        shapes.push(useShape(box(0)), useShape(box(4)), useShape(box(8)));
      });
      id = pool.acquire();
    } catch (error: unknown) {
      expect(codeOf(error)).toBe("spawned");
      return;
    }
    const [off, bouncy, removed] = shapes;
    pool.release(id);
    await world.advance(2); // Released, and a step ran since: Rapier has handled the disable.
    if (off) off.enabled = false;
    bouncy?.setMaterial({ restitution: 1 });
    removed?.remove();
    record?.add(box(12));
    // A mesh of 500 triangles loads in a worker: the add asks nothing of Rust for it.
    vi.stubGlobal(
      "Worker",
      class {
        postMessage(): void {}
      },
    );
    const [vertices, indices] = [new Float32Array(9), new Uint32Array(1500)];
    const big = record?.add({ shape: { type: "mesh", vertices, indices } });
    expect(world.physics._getBvhLoadState(big?.colliderId ?? -1)).not.toBeNull();
    big?.remove();
    for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
    _bvhWorkerCallbacks.clear();
    await world.advance(1);
    // Nothing holds a ball on a released actor, not even a collider added since the release.
    const early = world.ball(12);
    await world.advance(60);
    expect(world.y(early)).toBeLessThan(-1);
    world.engine.destroyEntity(early);
    pool.acquire();
    const dropped = async () => {
      const balls = [0, 4, 8, 12].map((x) => world.ball(x));
      const up = await world.rebounds(balls, 90);
      const held = balls.map((ball) => world.y(ball) > 0);
      for (const ball of balls) world.engine.destroyEntity(ball);
      return { held, bounced: (up[1] ?? 0) > 2 };
    };
    const changed = { held: [false, true, false, true], bounced: true };
    expect(await dropped()).toEqual(changed);

    // A body dropped by `disable()` comes back in the next life with every collider.
    body?.disable();
    pool.release(id);
    await world.advance(1);
    pool.acquire();
    expect(world.physics.hasBody(id)).toBe(true);
    expect(await dropped()).toEqual(changed);
  });
});
