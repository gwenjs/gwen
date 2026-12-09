import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActorPool } from "@gwenjs/core/actor";
import type { EntityId } from "@gwenjs/core";
import { entityIndex } from "@gwenjs/core/internal";
import "@gwenjs/physics2d";
import { Physics2DStaleEntityError } from "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";
import "@gwenjs/physics3d";
import { Physics3DStaleEntityError } from "@gwenjs/physics3d";
import { Physics3DPlugin } from "@gwenjs/physics3d";
import type { Physics3DAPI } from "@gwenjs/physics3d";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";

const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };

type Variant = "physics2d" | "physics3d";
type Contact = { entityA: EntityId; entityB: EntityId };

/** The count export a 2D engine may hold. */
interface Count2D {
  physics_get_collision_event_count(): number;
}

/** The count export a 3D engine holds. */
interface Count3D {
  physics3d_get_collision_event_count(): number;
}

function hasCount2D(engine: object): engine is Count2D {
  return "physics_get_collision_event_count" in engine;
}

function hasCount3D(engine: object): engine is Count3D {
  return "physics3d_get_collision_event_count" in engine;
}

function eventCount(handle: RealEngineHandle, variant: Variant): number {
  const bridge = handle.bridge.engine();
  if (variant === "physics2d") {
    return hasCount2D(bridge) ? bridge.physics_get_collision_event_count() : 0;
  }
  if (!hasCount3D(bridge)) throw new Error("expected the physics3d bridge");
  return bridge.physics3d_get_collision_event_count();
}

function physicsOf(handle: RealEngineHandle, variant: "physics2d"): Physics2DAPI;
function physicsOf(handle: RealEngineHandle, variant: "physics3d"): Physics3DAPI;
function physicsOf(handle: RealEngineHandle, variant: Variant): Physics2DAPI | Physics3DAPI;
function physicsOf(handle: RealEngineHandle, variant: Variant): Physics2DAPI | Physics3DAPI {
  return variant === "physics2d"
    ? handle.engine.inject("physics2d")
    : handle.engine.inject("physics3d");
}

function addBody(
  variant: Variant,
  physics: Physics2DAPI | Physics3DAPI,
  id: EntityId,
  x: number,
  vx: number,
  collider: boolean,
): void {
  if (variant === "physics2d") {
    const api = physics as Physics2DAPI;
    api.addRigidBody(id, "dynamic", x, 0, {
      gravityScale: 0,
      linearDamping: 0,
      initialVelocity: { vx, vy: 0 },
    });
    if (collider) api.addBoxCollider(id, 0.5, 0.5, { isSensor: true, colliderId: 0 });
    return;
  }
  const api = physics as Physics3DAPI;
  api.createBody(id, {
    kind: "dynamic",
    gravityScale: 0,
    linearDamping: 0,
    initialPosition: { x, y: 0, z: 0 },
    initialLinearVelocity: { x: vx, y: 0, z: 0 },
    ...(collider ? { colliders: [{ shape: BOX, isSensor: true, colliderId: 0 }] } : {}),
  });
}

function readVelocity(
  variant: Variant,
  physics: Physics2DAPI | Physics3DAPI,
  id: EntityId,
): number {
  if (variant === "physics2d") {
    const velocity = (physics as Physics2DAPI).getLinearVelocity(id);
    if (velocity === null) throw new Error("expected a physics2d velocity");
    return velocity.x;
  }
  const velocity = (physics as Physics3DAPI).getLinearVelocity(id);
  if (velocity === undefined) throw new Error("expected a physics3d velocity");
  return velocity.x;
}

function staleError(
  variant: Variant,
): typeof Physics2DStaleEntityError | typeof Physics3DStaleEntityError {
  return variant === "physics2d" ? Physics2DStaleEntityError : Physics3DStaleEntityError;
}

describe.each(["physics2d", "physics3d"] as const)("p54 stale physics handles (%s)", (variant) => {
  // Each test opens one engine through boot(). afterEach releases it.
  let opened: RealEngineHandle | undefined;

  afterEach(async () => {
    const handle = opened;
    opened = undefined;
    // A boot that threw already failed the test. Nothing is open to release.
    if (handle === undefined) return;
    await handle.dispose();
    expect(handle.engine.state).toBe("stopped");
  });

  async function boot(variant: Variant): Promise<RealEngineHandle> {
    const handle = await createRealEngine({ variant, maxEntities: 32 });
    opened = handle;
    if (variant === "physics2d") {
      await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    } else {
      await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
    }
    return handle;
  }

  it("(a) a recycled slot does not keep the destroyed body", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const first = handle.engine.createEntity();
    addBody(variant, physics, first, 0, 0, false);

    expect(handle.engine.destroyEntity(first)).toBe(true);
    const second = handle.engine.createEntity();
    expect(entityIndex(second)).toBe(entityIndex(first));

    if (variant === "physics2d") {
      expect((physics as Physics2DAPI).getPosition(second)).toBeNull();
      expect(() => (physics as Physics2DAPI).applyImpulse(first, 10, 0)).toThrow(
        staleError(variant),
      );
    } else {
      expect((physics as Physics3DAPI).hasBody(second)).toBe(false);
      expect(() => (physics as Physics3DAPI).applyImpulse(first, { x: 10 })).toThrow(
        staleError(variant),
      );
    }
  });

  it("(b) calls with the destroyed id do not change the new owner's velocity", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const first = handle.engine.createEntity();
    addBody(variant, physics, first, 0, 0, false);
    handle.engine.destroyEntity(first);

    const second = handle.engine.createEntity();
    expect(entityIndex(second)).toBe(entityIndex(first));
    addBody(variant, physics, second, 0, 3, false);

    if (variant === "physics2d") {
      const api = physics as Physics2DAPI;
      expect(() => api.setLinearVelocity(first, 0, 0)).toThrow(Physics2DStaleEntityError);
      expect(() => api.applyImpulse(first, 50, 0)).toThrow(Physics2DStaleEntityError);
      api.removeBody(first);
    } else {
      const api = physics as Physics3DAPI;
      expect(() => api.setLinearVelocity(first, { x: 0 })).toThrow(Physics3DStaleEntityError);
      expect(() => api.applyImpulse(first, { x: 50 })).toThrow(Physics3DStaleEntityError);
      expect(api.removeBody(first)).toBe(false);
    }

    await handle.advance(3, 1 / 60);
    expect(readVelocity(variant, physics, second)).toBeCloseTo(3, 2);
  });

  it("(c) contact ids are the ids returned by createEntity", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const left = handle.engine.createEntity();
    const right = handle.engine.createEntity();
    addBody(variant, physics, left, 0, 0, true);
    addBody(variant, physics, right, 0.2, 0, true);

    const seen: Contact[] = [];
    handle.engine.hooks.hook("physics:collision", (contacts: readonly Contact[]) => {
      seen.push(...contacts);
    });

    await handle.advance(8, 1 / 60);

    expect(
      seen.some(
        (contact) =>
          (contact.entityA === left && contact.entityB === right) ||
          (contact.entityA === right && contact.entityB === left),
      ),
    ).toBe(true);
  });

  it("(d) a slot reused between step and contact dispatch is not named", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const first = handle.engine.createEntity();
    const other = handle.engine.createEntity();
    addBody(variant, physics, first, 0, 0, true);
    addBody(variant, physics, other, 0.2, 0, true);

    const seen: Contact[] = [];
    handle.engine.hooks.hook("physics:collision", (contacts: readonly Contact[]) => {
      seen.push(...contacts);
    });

    let swapped = false;
    let spawned: EntityId | null = null;
    handle.engine.hooks.hook("engine:before-update", () => {
      seen.length = 0;
      if (swapped) return;
      if (eventCount(handle, variant) <= 0) return;
      swapped = true;
      handle.engine.destroyEntity(first);
      spawned = handle.engine.createEntity();
      addBody(variant, physics, spawned, 0, 0, true);
    });

    for (let frame = 0; frame < 10 && !swapped; frame += 1) {
      await handle.advance(1, 1 / 60);
    }

    expect(swapped).toBe(true);
    expect(spawned).not.toBeNull();
    expect(entityIndex(spawned!)).toBe(entityIndex(first));
    expect(seen.some((contact) => contact.entityA === spawned || contact.entityB === spawned)).toBe(
      false,
    );
  });

  it("(e) pool release then acquire keeps the same id and the body", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const Actor = defineActor(definePrefab([]), () => {});
    await handle.engine.use(Actor._plugin);
    const poolDef = defineActorPool(Actor, { size: 2 });
    await handle.engine.use(poolDef.plugin);
    const pool = handle.engine.run(() => useActorPool(poolDef));

    const id = pool.acquire();
    addBody(variant, physics, id, 0, 1, false);
    pool.release(id);
    await handle.advance(1, 1 / 60);
    const again = pool.acquire();

    expect(again).toBe(id);
    if (variant === "physics2d") {
      expect(() => (physics as Physics2DAPI).applyImpulse(again, 0, 0)).not.toThrow();
      expect((physics as Physics2DAPI).getPosition(again)).not.toBeNull();
    } else {
      expect(() => (physics as Physics3DAPI).applyImpulse(again, { x: 0 })).not.toThrow();
      expect((physics as Physics3DAPI).hasBody(again)).toBe(true);
    }
  });

  it("(f) a destroyed prefab onCollision never fires for the reused slot", async () => {
    const handle = await boot(variant);
    const physics = physicsOf(handle, variant);
    const first = handle.engine.createEntity();
    const calls: EntityId[] = [];
    const onCollision = (self: EntityId) => {
      calls.push(self);
    };

    if (variant === "physics2d") {
      await handle.engine.hooks.callHook("prefab:instantiate", first, {
        physics2d: {
          bodyType: "dynamic",
          gravityScale: 0,
          linearDamping: 0,
          colliders: [{ shape: "box", hw: 16, hh: 16, isSensor: true, colliderId: 0 }],
          onCollision,
        },
      });
      (physics as Physics2DAPI).removeBody(first);
    } else {
      await handle.engine.hooks.callHook("prefab:instantiate", first, {
        physics3d: {
          body: {
            kind: "dynamic",
            gravityScale: 0,
            linearDamping: 0,
            initialPosition: { x: 0, y: 0, z: 0 },
            colliders: [{ shape: BOX, isSensor: true, colliderId: 0 }],
          },
          onCollision,
        },
      });
      expect((physics as Physics3DAPI).removeBody(first)).toBe(true);
    }

    expect(handle.engine.destroyEntity(first)).toBe(true);
    const second = handle.engine.createEntity();
    const other = handle.engine.createEntity();
    expect(entityIndex(second)).toBe(entityIndex(first));
    addBody(variant, physics, second, 0, 0, true);
    addBody(variant, physics, other, 0.2, 0, true);

    await handle.advance(8, 1 / 60);
    expect(calls).toEqual([]);
  });
});
