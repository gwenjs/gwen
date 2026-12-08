/**
 * PR-08: Entity-native physics API enforcement.
 *
 * Verifies that the public Physics2D API surface operates exclusively on
 * EntityId semantics — no slot-index argument required by any public method.
 */

import { afterEach, describe, it, expect, vi } from "vitest";
import type { Mock } from "vitest";
import type {
  Physics2DAPI,
  CollisionContact,
  ResolvedCollisionContact,
  PhysicsEntitySnapshot,
} from "../src/types";
import { GwenWasmError, type EntityId } from "@gwenjs/core";
import { GwenError } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { engineContext, entityIndex, getWasmBridge } from "@gwenjs/core/internal";
import { Physics2DErrorCodes, Physics2DPlugin, Physics2DStaleEntityError } from "../src";
import { fullBridge } from "./support/full-bridge";

vi.mock("@gwenjs/core/internal", async (importOriginal) => {
  const original = await importOriginal<typeof import("@gwenjs/core/internal")>();
  return { ...original, getWasmBridge: vi.fn() };
});

// ── API method signatures use EntityId, not number slots ─────────────────────

describe("Physics2DAPI — EntityId-native surface", () => {
  it("addBody accepts EntityId (bigint)", () => {
    // Compile-time check: EntityId is a branded bigint.
    // This test ensures the public API type accepts EntityId without casting.
    const id = BigInt(1) as EntityId;
    type AddBodyFn = Physics2DAPI["addBody"];
    // The first parameter must be assignable from EntityId
    type FirstParam = Parameters<AddBodyFn>[0];
    const _check: FirstParam = id;
    expect(typeof _check).toBe("bigint");
  });

  it("removeBody accepts EntityId", () => {
    const id = BigInt(1) as EntityId;
    type RemoveBodyFn = Physics2DAPI["removeBody"];
    type FirstParam = Parameters<RemoveBodyFn>[0];
    const _check: FirstParam = id;
    expect(typeof _check).toBe("bigint");
  });

  it("setBodyVelocity accepts EntityId", () => {
    const id = BigInt(1) as EntityId;
    type Fn = Physics2DAPI["setBodyVelocity"];
    type FirstParam = Parameters<Fn>[0];
    const _check: FirstParam = id;
    expect(typeof _check).toBe("bigint");
  });

  it("getBodyState accepts EntityId", () => {
    const id = BigInt(1) as EntityId;
    type Fn = Physics2DAPI["getBodyState"];
    type FirstParam = Parameters<Fn>[0];
    const _check: FirstParam = id;
    expect(typeof _check).toBe("bigint");
  });
});

// ── CollisionContact already provides EntityId fields ─────────────────────────

describe("CollisionContact — EntityId fields present", () => {
  it("has entityA and entityB as EntityId", () => {
    // Construct a mock contact using only EntityId semantics
    const mockContact: CollisionContact = {
      entityA: BigInt(1) as EntityId,
      entityB: BigInt(2) as EntityId,
      started: true,
    };

    expect(typeof mockContact.entityA).toBe("bigint");
    expect(typeof mockContact.entityB).toBe("bigint");
    expect(mockContact.started).toBe(true);
  });

  it("consumer code should only need entityA/entityB", () => {
    // Simulate a handler that only uses EntityId fields
    const handler = (contacts: ReadonlyArray<CollisionContact>) => {
      return contacts.map(({ entityA, entityB, started }) => ({
        a: entityA,
        b: entityB,
        started,
      }));
    };

    const result = handler([
      {
        entityA: BigInt(10) as EntityId,
        entityB: BigInt(20) as EntityId,
        started: true,
      },
    ]);

    expect(result[0].a).toBe(BigInt(10));
    expect(result[0].b).toBe(BigInt(20));
  });
});

// ── ResolvedCollisionContact — EntityId fields present ────────────────────────

describe("ResolvedCollisionContact — EntityId fields present", () => {
  it("entityA and entityB are present and typed as EntityId", () => {
    const contact: ResolvedCollisionContact = {
      entityA: BigInt(5) as EntityId,
      entityB: BigInt(6) as EntityId,
      started: false,
    };

    expect(typeof contact.entityA).toBe("bigint");
    expect(typeof contact.entityB).toBe("bigint");
  });
});

// ── PhysicsEntitySnapshot — EntityId is the primary key ──────────────────────

describe("PhysicsEntitySnapshot — entityId is primary key", () => {
  it("entityId is the primary key", () => {
    const snapshot: PhysicsEntitySnapshot = {
      entityId: BigInt(99) as EntityId,
      position: { x: 1, y: 2, rotation: 0 },
      velocity: { x: 0, y: 0 },
    };

    expect(typeof snapshot.entityId).toBe("bigint");
    expect(snapshot.entityId).toBe(BigInt(99));
  });
});

/** `physics_teleport_body` stand-in: records each call and throws `refusal` when one is set. */
interface TeleportExport {
  (slot: number, x: number, y: number): void;
  readonly calls: Array<[number, number, number]>;
  refusal: Error | null;
}

function teleportExport(): TeleportExport {
  const fake: TeleportExport = Object.assign(
    (slot: number, x: number, y: number): void => {
      fake.calls.push([slot, x, y]);
      if (fake.refusal !== null) throw fake.refusal;
    },
    { calls: [], refusal: null },
  );
  return fake;
}

/** Byte offset of the fake read scratch in the mock memory, clear of the collision ring at 0. */
const READ_SCRATCH_PTR = 60_000;

function mockPhysicsWasm() {
  return {
    ...fullBridge,
    physics_init: vi.fn(),
    physics_add_rigid_body: vi.fn().mockReturnValue(7),
    physics_add_box_collider: vi.fn(),
    physics_add_ball_collider: vi.fn(),
    physics_remove_rigid_body: vi.fn(),
    physics_set_kinematic_position: vi.fn().mockReturnValue(1),
    physics_teleport_body: teleportExport(),
    physics_apply_impulse: vi.fn(),
    physics_set_linear_velocity: vi.fn(),
    physics_read_linear_velocity: () => true,
    physics_read_position: () => true,
    physics_get_read_scratch_ptr: () => READ_SCRATCH_PTR,
    physics_set_linear_damping: vi.fn(),
    physics_set_quality: vi.fn(),
    physics_set_max_linear_velocity: () => 1,
    physics_take_disabled_slots: () => new Uint32Array(),
    physics_set_transform_checks: () => {},
    physics_take_transform_conflicts: () => new Uint32Array(),
    physics_set_event_coalescing: vi.fn(),
    physics_set_global_ccd_enabled: vi.fn(),
    physics_step: vi.fn(),
    physics_get_collision_events_ptr: vi.fn().mockReturnValue(0),
    physics_get_collision_event_count: vi.fn().mockReturnValue(0),
    physics_consume_event_metrics: vi.fn().mockReturnValue([0, 0, 0, 0]),
  };
}

/** What `installPhysics2D` opened: each entry tears its plugin down and unsets the context. */
const installed: Array<() => void> = [];

afterEach(() => {
  for (const release of installed.splice(0, installed.length)) release();
});

/** A plugin set up on a fake engine, with the engine context set. Released in `afterEach`. */
function installPhysics2D(wasm = mockPhysicsWasm()) {
  (getWasmBridge as Mock).mockReturnValue({
    variant: "physics2d",
    hasPhysics: () => true,
    getPhysicsBridge: () => wasm,
    engine: () => wasm,
    getLinearMemory: () => ({ buffer: new ArrayBuffer(65536) }),
  });
  const alive = new Set<bigint>();
  const provided = new Map<string, unknown>();
  const engine = {
    logger: undefined,
    isAlive: (id: EntityId) => alive.has(id),
    provide: (key: string, value: unknown) => {
      provided.set(key, value);
    },
    hooks: {
      hook: vi.fn(() => () => {}),
      callHook: vi.fn(),
    },
    disposables: { add() {} },
  };
  const plugin = Physics2DPlugin();
  engineContext.set(engine as never, true);
  installed.push(() => {
    plugin.teardown?.();
    engineContext.unset();
  });
  plugin.setup!(engine as never);
  return {
    wasm,
    alive,
    api: provided.get("physics2d") as Physics2DAPI,
    plugin,
  };
}

function expectStaleEntity(operation: string, id: EntityId, run: () => unknown): void {
  try {
    run();
    expect.fail(`${operation} should throw`);
  } catch (error) {
    expect(error).toBeInstanceOf(Physics2DStaleEntityError);
    const stale = error as Physics2DStaleEntityError;
    expect(stale.code).toBe(Physics2DErrorCodes.STALE_ENTITY);
    expect(stale.operation).toBe(operation);
    expect(stale.entityId).toBe(id);
  }
}

/** The `GwenError` that `run` throws, or `undefined` when it throws something else or nothing. */
function captureError(run: () => unknown): GwenError | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenError) return error;
  }
  return undefined;
}

describe("Physics2D stale entity guards", () => {
  const dead = 5n as EntityId;

  it("throws Physics2DStaleEntityError from every guarded method", () => {
    const { api } = installPhysics2D();
    const calls: Array<[string, () => unknown]> = [
      ["addRigidBody", () => api.addRigidBody(dead, "dynamic", 0, 0)],
      ["setKinematicPosition", () => api.setKinematicPosition(dead, 1, 2)],
      ["setKinematicPositionWithAngle", () => api.setKinematicPositionWithAngle(dead, 1, 2, 0)],
      ["applyImpulse", () => api.applyImpulse(dead, 1, 0)],
      ["setLinearVelocity", () => api.setLinearVelocity(dead, 1, 0)],
      ["getLinearVelocity", () => api.getLinearVelocity(dead)],
      ["setLinearDamping", () => api.setLinearDamping(dead, 0)],
      ["getPosition", () => api.getPosition(dead)],
      ["getSensorState", () => api.getSensorState(dead, 1)],
      ["updateSensorState", () => api.updateSensorState(dead, 1, true)],
    ];

    for (const [operation, run] of calls) {
      expectStaleEntity(operation, dead, run);
    }
  });

  it("teleportBody throws PHYSICS2D:STALE_ENTITY for a dead entity", () => {
    const { api, wasm } = installPhysics2D();
    expect(typeof api.teleportBody).toBe("function");
    expectStaleEntity("teleportBody", dead, () => api.teleportBody(dead, 1, 2));
    expect(wasm.physics_teleport_body.calls).toEqual([]);
  });

  it("teleportBody throws PHYSICS2D:BODY_NOT_FOUND for a live entity with no body", () => {
    const { api, wasm, alive } = installPhysics2D();
    const id = 3n as EntityId;
    alive.add(id);
    expect(typeof api.teleportBody).toBe("function");
    const caught = captureError(() => api.teleportBody(id, 1, 2));
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught?.code).toBe(Physics2DErrorCodes.BODY_NOT_FOUND);
    expect(caught?.message).toContain("teleportBody rejected an entity with no rigid body.");
    expect(wasm.physics_teleport_body.calls).toEqual([]);
  });

  it("teleportBody calls physics_teleport_body with the slot and the position", () => {
    const { api, wasm, alive } = installPhysics2D();
    const id = 3n as EntityId;
    alive.add(id);
    api.addRigidBody(id, "dynamic", 0, 0);
    expect(typeof api.teleportBody).toBe("function");
    api.teleportBody(id, 12, -7);
    expect(wasm.physics_teleport_body.calls).toEqual([[entityIndex(id), 12, -7]]);
  });

  it("teleportBody forwards PHYSICS2D:INVALID_POSITION from the glue as a GwenWasmError", () => {
    const { api, wasm, alive } = installPhysics2D();
    const id = 3n as EntityId;
    alive.add(id);
    api.addRigidBody(id, "dynamic", 0, 0);
    wasm.physics_teleport_body.refusal = Object.assign(
      new Error("physics2d teleport field x is NaN"),
      { code: "PHYSICS2D:INVALID_POSITION" },
    );
    expect(typeof api.teleportBody).toBe("function");
    const caught = captureError(() => api.teleportBody(id, Number.NaN, 0));
    expect(caught).toBeInstanceOf(GwenWasmError);
    expect(caught).toMatchObject({
      code: Physics2DErrorCodes.INVALID_POSITION,
      exportName: "physics_teleport_body",
    });
  });

  it("does not remove the recycled slot when removeBody is stale", () => {
    const { api, wasm, alive } = installPhysics2D();
    const owner = 1n as EntityId;
    const stale = ((1n << 32n) | 1n) as EntityId;
    alive.add(owner);
    api.addRigidBody(owner, "dynamic", 0, 0);
    wasm.physics_remove_rigid_body.mockClear();

    api.removeBody(stale);

    expect(wasm.physics_remove_rigid_body).not.toHaveBeenCalled();
    api.removeBody(owner);
    expect(wasm.physics_remove_rigid_body).toHaveBeenCalledWith(1);
  });

  it("addBoxCollider(entityId) attaches the collider to that entity's body", () => {
    const { api, wasm, alive } = installPhysics2D();
    const id = 3n as EntityId;
    alive.add(id);
    const handle = api.addRigidBody(id, "dynamic", 0, 0);
    wasm.physics_add_box_collider.mockClear();
    api.addBoxCollider(id, 0.5, 0.4);
    expect(wasm.physics_add_box_collider).toHaveBeenCalledWith(
      handle,
      0.5,
      0.4,
      0,
      0.5,
      0,
      1,
      0xffffffff,
      0xffffffff,
      undefined,
      undefined,
      undefined,
      0,
    );
  });

  it("addBallCollider(entityId) attaches the collider to that entity's body", () => {
    const { api, wasm, alive } = installPhysics2D();
    const id = 4n as EntityId;
    alive.add(id);
    const handle = api.addRigidBody(id, "dynamic", 0, 0);
    wasm.physics_add_ball_collider.mockClear();
    api.addBallCollider(id, 0.3);
    expect(wasm.physics_add_ball_collider).toHaveBeenCalledWith(
      handle,
      0.3,
      0,
      0.5,
      0,
      1,
      0xffffffff,
      0xffffffff,
      undefined,
      undefined,
      undefined,
    );
  });

  it("addBoxCollider on a stale entity throws PHYSICS2D:STALE_ENTITY", () => {
    const { api } = installPhysics2D();
    const dead = 9n as EntityId;
    let message = "";
    try {
      api.addBoxCollider(dead, 0.5, 0.5);
    } catch (error) {
      if (error instanceof Physics2DStaleEntityError) message = error.message;
    }
    expect(message).toContain("addBoxCollider rejected a stale entity.");
  });

  it("addBallCollider on a stale entity throws PHYSICS2D:STALE_ENTITY", () => {
    const { api } = installPhysics2D();
    const dead = 10n as EntityId;
    let message = "";
    try {
      api.addBallCollider(dead, 0.5);
    } catch (error) {
      if (error instanceof Physics2DStaleEntityError) message = error.message;
    }
    expect(message).toContain("addBallCollider rejected a stale entity.");
  });

  it("addBoxCollider on a live entity without a body throws PHYSICS2D:BODY_NOT_FOUND", () => {
    const { api, alive } = installPhysics2D();
    const id = 2n as EntityId;
    alive.add(id);
    api.addRigidBody(id, "dynamic", 0, 0);
    api.removeBody(id);
    let code = "";
    try {
      api.addBoxCollider(id, 0.5, 0.5);
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error) {
        const value = error.code;
        if (typeof value === "string") code = value;
      }
    }
    expect(code).toBe(Physics2DErrorCodes.BODY_NOT_FOUND);
  });

  it("addBallCollider on a live entity without a body throws PHYSICS2D:BODY_NOT_FOUND", () => {
    const { api, alive } = installPhysics2D();
    const id = 6n as EntityId;
    alive.add(id);
    let code = "";
    try {
      api.addBallCollider(id, 0.5);
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error) {
        const value = error.code;
        if (typeof value === "string") code = value;
      }
    }
    expect(code).toBe(Physics2DErrorCodes.BODY_NOT_FOUND);
  });

  it("clears sensor contacts when engine.destroyEntity runs", async () => {
    const wasm = mockPhysicsWasm();
    (getWasmBridge as Mock).mockReturnValue({
      variant: "physics2d",
      hasPhysics: () => true,
      getPhysicsBridge: () => wasm,
      engine: () => wasm,
      engine: () => wasm,
      getLinearMemory: () => ({ buffer: new ArrayBuffer(65536) }),
    });
    const engine = await createEngine({ maxEntities: 16 });
    engine.activate();
    try {
      const plugin = Physics2DPlugin();
      await engine.use(plugin);
      const api = engine.inject("physics2d");

      const first = engine.createEntity();
      api.addRigidBody(first, "dynamic", 0, 0);
      api.updateSensorState(first, 3, true);
      expect(api.getSensorState(first, 3).contactCount).toBe(1);

      expect(engine.destroyEntity(first)).toBe(true);
      const second = engine.createEntity();
      expect(entityIndex(second)).toBe(entityIndex(first));
      api.addRigidBody(second, "dynamic", 0, 0);
      expect(api.getSensorState(second, 3)).toEqual({ contactCount: 0, isActive: false });
    } finally {
      engine.deactivate();
      await engine.stop();
    }
  });

  it("unhooks every registered hook on teardown", async () => {
    const wasm = mockPhysicsWasm();
    (getWasmBridge as Mock).mockReturnValue({
      variant: "physics2d",
      hasPhysics: () => true,
      getPhysicsBridge: () => wasm,
      engine: () => wasm,
      engine: () => wasm,
      getLinearMemory: () => ({ buffer: new ArrayBuffer(65536) }),
    });
    const engine = await createEngine({ maxEntities: 16 });
    engine.activate();
    const plugin = Physics2DPlugin();
    try {
      const listeners = engine.getStats().hookListeners;
      await engine.use(plugin);
      expect(engine.getStats().hookListeners).toBeGreaterThan(listeners);
      const steps = wasm.physics_step.mock.calls.length;
      await engine.hooks.callHook("engine:before-update", 0.016);
      expect(wasm.physics_step).toHaveBeenCalledTimes(steps + 1);
      await engine.unuse(plugin.name);
      expect(engine.getStats().hookListeners).toBe(listeners);
      await engine.hooks.callHook("engine:before-update", 0.016);
      expect(wasm.physics_step).toHaveBeenCalledTimes(steps + 1);
    } finally {
      engine.deactivate();
      await engine.stop();
    }
  });
});
