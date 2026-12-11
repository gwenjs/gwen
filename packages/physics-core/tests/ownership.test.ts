/**
 * The owner record, the stale guard and the stale entity class, once for 2D and 3D.
 */

import { createEntityId, type EntityId } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

/** An engine that knows which ids are alive. */
function engineWith(...alive: EntityId[]): { isAlive(id: EntityId): boolean } {
  const set = new Set<EntityId>(alive);
  return { isAlive: (id) => set.has(id) };
}

function thrown(body: () => unknown): unknown {
  try {
    body();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("physics-core ownership", () => {
  it("guardOwner returns slot, undefined or throws the class", () => {
    expect(api.guardOwner).toBeTypeOf("function");
    expect(api.PhysicsStaleEntityError).toBeTypeOf("function");

    class TestStaleError extends api.PhysicsStaleEntityError {
      constructor(entityId: EntityId, operation: string) {
        super("TEST:STALE_ENTITY", entityId, operation);
      }
    }
    const owner = createEntityId(0, 1);
    const live = createEntityId(3, 1);
    const dead = createEntityId(4, 1);
    const ownership = {
      ownerBySlot: new Map<number, EntityId>([[0, owner]]),
      ownerChangedSinceStep: new Set<number>(),
    };
    const engine = engineWith(owner, live);

    // Slot 0 is a valid slot: the owner of slot 0 gets 0, not undefined.
    expect(api.guardOwner(ownership, engine, owner, "applyImpulse", TestStaleError)).toBe(0);
    expect(api.guardOwner(ownership, engine, live, "applyImpulse", TestStaleError)).toBeUndefined();

    const error = thrown(() =>
      api.guardOwner(ownership, engine, dead, "applyImpulse", TestStaleError),
    );
    expect(error).toBeInstanceOf(TestStaleError);
    expect(error).toBeInstanceOf(api.PhysicsStaleEntityError);
    if (!(error instanceof api.PhysicsStaleEntityError)) throw new Error("wrong class");
    expect(error.code).toBe("TEST:STALE_ENTITY");
    expect(error.entityId).toBe(dead);
    expect(error.operation).toBe("applyImpulse");
    expect(error.message).toContain("applyImpulse rejected a stale entity.");
    expect(error.name).toBe("TestStaleError");

    // No engine: nothing is dead.
    expect(api.guardOwner(ownership, null, dead, "applyImpulse", TestStaleError)).toBeUndefined();
  });

  it("ownerOf drops a changed slot", () => {
    expect(api.ownerOf).toBeTypeOf("function");
    expect(api.ownsBody).toBeTypeOf("function");

    const id = createEntityId(2, 1);
    const other = createEntityId(2, 2);
    const ownership = {
      ownerBySlot: new Map<number, EntityId>([[2, id]]),
      ownerChangedSinceStep: new Set<number>(),
    };

    expect(api.ownerOf(ownership, 2)).toBe(id);
    expect(api.ownerOf(ownership, 9)).toBeUndefined();
    expect(api.ownsBody(ownership, id)).toBe(true);
    expect(api.ownsBody(ownership, other)).toBe(false);

    ownership.ownerChangedSinceStep.add(2);
    expect(api.ownerOf(ownership, 2)).toBeUndefined();
    // The record itself still holds the owner: only the step view drops it.
    expect(api.ownsBody(ownership, id)).toBe(true);
  });

  it("isStaleEntity without engine and for a dead id", () => {
    expect(api.isStaleEntity).toBeTypeOf("function");

    const alive = createEntityId(1, 1);
    const dead = createEntityId(2, 1);
    const engine = engineWith(alive);

    expect(api.isStaleEntity(null, dead)).toBe(false);
    expect(api.isStaleEntity(engine, alive)).toBe(false);
    expect(api.isStaleEntity(engine, dead)).toBe(true);
  });
});
