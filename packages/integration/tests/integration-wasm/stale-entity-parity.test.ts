import { afterEach, describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "@gwenjs/physics2d";
import { Physics2DPlugin, Physics2DStaleEntityError } from "@gwenjs/physics2d";
import "@gwenjs/physics3d";
import { Physics3DPlugin, Physics3DStaleEntityError } from "@gwenjs/physics3d";

const SHARED_PARENT = "PhysicsStaleEntityError";

/** The class `error` is an instance of, one step above its own class. */
function parentClassOf(error: object): { name: string } | undefined {
  const own: object | null = Object.getPrototypeOf(error);
  if (own === null) return undefined;
  const parent: object | null = Object.getPrototypeOf(own);
  return parent === null ? undefined : parent.constructor;
}

function thrownBy(call: () => unknown): Error {
  try {
    call();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected the call to throw");
}

describe("stale entity errors share one parent", () => {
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
  function staleCall2d(handle: RealEngineHandle): () => unknown {
    const physics = handle.engine.inject("physics2d");
    const id: EntityId = handle.engine.createEntity();
    physics.addRigidBody(id, "dynamic", 0, 0, { gravityScale: 0 });
    handle.engine.destroyEntity(id);
    return () => physics.applyImpulse(id, 1, 0);
  }

  function staleCall3d(handle: RealEngineHandle): () => unknown {
    const physics = handle.engine.inject("physics3d");
    const id: EntityId = handle.engine.createEntity();
    physics.createBody(id, { kind: "dynamic", gravityScale: 0 });
    handle.engine.destroyEntity(id);
    return () => physics.applyImpulse(id, { x: 1 });
  }

  it("both stale errors share one parent", () => {
    const parent2d: object | null = Object.getPrototypeOf(Physics2DStaleEntityError.prototype);
    const parent3d: object | null = Object.getPrototypeOf(Physics3DStaleEntityError.prototype);

    expect(parent2d).toBe(parent3d);
    expect(parent2d?.constructor.name).toBe(SHARED_PARENT);
  });

  it("old classes keep name, entityId, operation and parent", async () => {
    const id = (await boot2d()).engine.createEntity();
    const error2d = new Physics2DStaleEntityError(id, "applyImpulse");
    const error3d = new Physics3DStaleEntityError(id, "applyImpulse");

    expect(error2d.name).toBe("Physics2DStaleEntityError");
    expect(error2d.code).toBe("PHYSICS2D:STALE_ENTITY");
    expect(error2d.entityId).toBe(id);
    expect(error2d.operation).toBe("applyImpulse");
    expect(error2d.message).toContain("applyImpulse rejected a stale entity.");
    expect(parentClassOf(error2d)?.name).toBe(SHARED_PARENT);

    expect(error3d.name).toBe("Physics3DStaleEntityError");
    expect(error3d.code).toBe("PHYSICS3D:STALE_ENTITY");
    expect(error3d.entityId).toBe(id);
    expect(error3d.operation).toBe("applyImpulse");
    expect(error3d.message).toContain("applyImpulse rejected a stale entity.");
    expect(parentClassOf(error3d)?.name).toBe(SHARED_PARENT);
  });

  it("a second stale call, same parent", async () => {
    const call2d = staleCall2d(await boot2d());
    const first2d = thrownBy(call2d);
    const second2d = thrownBy(call2d);
    expect(first2d).toBeInstanceOf(Physics2DStaleEntityError);
    expect(second2d).toBeInstanceOf(Physics2DStaleEntityError);
    expect(parentClassOf(second2d)?.name).toBe(SHARED_PARENT);

    const call3d = staleCall3d(await boot3d());
    const first3d = thrownBy(call3d);
    const second3d = thrownBy(call3d);
    expect(first3d).toBeInstanceOf(Physics3DStaleEntityError);
    expect(second3d).toBeInstanceOf(Physics3DStaleEntityError);
    expect(parentClassOf(second3d)?.name).toBe(SHARED_PARENT);
  });

  it("a 2D and a 3D engine throw their own subclass", async () => {
    const call2d = staleCall2d(await boot2d());
    const call3d = staleCall3d(await boot3d());

    const error2d = thrownBy(call2d);
    const error3d = thrownBy(call3d);

    expect(error2d).toBeInstanceOf(Physics2DStaleEntityError);
    expect(error2d).not.toBeInstanceOf(Physics3DStaleEntityError);
    expect(error3d).toBeInstanceOf(Physics3DStaleEntityError);
    expect(error3d).not.toBeInstanceOf(Physics2DStaleEntityError);
    expect(parentClassOf(error2d)).toBe(parentClassOf(error3d));
    expect(parentClassOf(error2d)?.name).toBe(SHARED_PARENT);
  });
});
