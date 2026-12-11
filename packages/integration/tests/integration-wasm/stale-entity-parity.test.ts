import { afterEach, describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import "@gwenjs/physics3d";
import { Physics3DPlugin } from "@gwenjs/physics3d";

function thrownBy(call: () => unknown): Error {
  try {
    call();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected the call to throw");
}

describe("stale entity errors", () => {
  // Every engine a test opens is pushed here. afterEach releases them all.
  const opened: RealEngineHandle[] = [];

  afterEach(async () => {
    const handles = opened.splice(0);
    for (const handle of handles) await handle.dispose();
  });

  async function boot2d(): Promise<RealEngineHandle> {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    opened.push(handle);
    await handle.engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    return handle;
  }

  async function boot3d(): Promise<RealEngineHandle> {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    opened.push(handle);
    await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
    return handle;
  }

  /** A body on a destroyed entity, then the stale impulse call of each dimension. */
  function staleCall2d(handle: RealEngineHandle): { id: EntityId; call: () => unknown } {
    const physics = handle.engine.inject("physics2d");
    const id: EntityId = handle.engine.createEntity();
    physics.addRigidBody(id, "dynamic", 0, 0, { gravityScale: 0 });
    handle.engine.destroyEntity(id);
    return { id, call: () => physics.applyImpulse(id, 1, 0) };
  }

  function staleCall3d(handle: RealEngineHandle): { id: EntityId; call: () => unknown } {
    const physics = handle.engine.inject("physics3d");
    const id: EntityId = handle.engine.createEntity();
    physics.createBody(id, { kind: "dynamic", gravityScale: 0 });
    handle.engine.destroyEntity(id);
    return { id, call: () => physics.applyImpulse(id, { x: 1 }) };
  }

  it("2D and 3D stale calls throw PhysicsStaleEntityError itself with their own code", async () => {
    const rows = [
      { stale: staleCall2d(await boot2d()), code: "PHYSICS2D:STALE_ENTITY" },
      { stale: staleCall3d(await boot3d()), code: "PHYSICS3D:STALE_ENTITY" },
    ];
    // The first call and a second call on the same id, in both dimensions.
    const thrown = rows.flatMap(({ stale }) => [thrownBy(stale.call), thrownBy(stale.call)]);

    // One class for all four errors: 2D and 3D share the constructor.
    const shared = thrown[0]?.constructor;
    for (const error of thrown) expect(error.constructor).toBe(shared);
    expect(shared?.name).toBe("PhysicsStaleEntityError");

    for (const [index, error] of thrown.entries()) {
      const row = rows[Math.floor(index / 2)];
      expect(error.name).toBe("PhysicsStaleEntityError");
      expect(error).toMatchObject({
        code: row?.code,
        entityId: row?.stale.id,
        operation: "applyImpulse",
      });
      expect(error.message).toContain("applyImpulse rejected a stale entity.");
    }
  });
});
