/**
 * Tests for Physics3D collision event parsing, hook dispatch, sensor state
 * updates, and per-entity callbacks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withSetupExports } from "./support/complete-bridge";

// ─── Mock WASM bridge ────────────────────────────────────────────────────────

const physics3dInit = vi.fn();
const physics3dStep = vi.fn();
const physics3dAddBody = vi.fn(() => true);
const physics3dRemoveBody = vi.fn(() => true);

// Simulated event ring buffer
let mockEventCount = 0;
let mockEventsPtr = 0;
let mockMemoryBuffer: ArrayBuffer | null = null;

const physics3dGetCollisionEventsPtr = vi.fn(() => mockEventsPtr);
const physics3dGetCollisionEventCount = vi.fn(() => mockEventCount);
const physics3dConsumeEvents = vi.fn();
const physics3dGetBodyState = vi.fn((_idx: number) => new Float32Array(13));
const physics3dSetBodyState = vi.fn(() => true);
const physics3dGetLinearVelocity = vi.fn((_idx: number) => new Float32Array(3));
const physics3dGetAngularVelocity = vi.fn((_idx: number) => new Float32Array(3));
const physics3dGetBodyKind = vi.fn(() => 1);
const physics3dSetBodyKind = vi.fn(() => true);

const mockBridge = {
  variant: "physics3d" as const,
  engine: (): object => mockBridge.getPhysicsBridge(),
  getPhysicsBridge: vi.fn(() => ({
    ...withSetupExports({}),
    physics3d_init: physics3dInit,
    physics3d_step: physics3dStep,
    physics3d_add_body: physics3dAddBody,
    physics3d_get_cc_sab_ptr: () => 0,
    physics3d_remove_body: physics3dRemoveBody,
    physics3d_add_box_collider: () => true,
    physics3d_get_body_state: physics3dGetBodyState,
    physics3d_set_body_state: physics3dSetBodyState,
    physics3d_get_linear_velocity: physics3dGetLinearVelocity,
    physics3d_set_linear_velocity: vi.fn(() => true),
    physics3d_get_angular_velocity: physics3dGetAngularVelocity,
    physics3d_set_angular_velocity: vi.fn(() => true),
    physics3d_apply_impulse: vi.fn(() => true),
    physics3d_get_body_kind: physics3dGetBodyKind,
    physics3d_set_body_kind: physics3dSetBodyKind,
    physics3d_get_collision_events_ptr: physics3dGetCollisionEventsPtr,
    physics3d_get_collision_event_count: physics3dGetCollisionEventCount,
    physics3d_consume_events: physics3dConsumeEvents,
  })),
  getLinearMemory: vi.fn(() => (mockMemoryBuffer ? { buffer: mockMemoryBuffer } : null)),
  getEntityGeneration: vi.fn((_slot: number) => 0),
};

type Reporter = typeof import("@gwenjs/core/internal").reportRejectedHook;
const hooks = vi.hoisted((): { report?: Reporter } => ({}));

vi.mock("@gwenjs/core/internal", async (importOriginal) => {
  const original = await importOriginal<typeof import("@gwenjs/core/internal")>();
  hooks.report = original.reportRejectedHook;
  const core = await import("@gwenjs/core");
  return { ...original, getWasmBridge: core.getWasmBridge };
});

vi.mock("@gwenjs/core", () => ({
  getWasmBridge: () => mockBridge,
  unpackEntityId: (id: bigint) => ({
    index: Number(id & 0xffffffffn),
    generation: Number((id >> 32n) & 0xffffffffn),
  }),
  createEntityId: (index: number, generation: number) =>
    BigInt(index) | (BigInt(generation) << 32n),
  entityIndex: (id: bigint) => Number(id & 0xffffffffn),
  createEngineLocal,
  useEngine,
  asFullEngine,
  reportRejectedHook: (...args: Parameters<Reporter>) => hooks.report?.(...args),
  GwenContextError,
  CoreErrorCodes,
  GwenPluginNotFoundError,
}));

import { createEngineLocal } from "../../core/src/engine/engine-local.ts";
import { asFullEngine, useEngine, GwenContextError } from "../../core/src/engine/context.ts";
import {
  CoreErrorCodes,
  GwenPluginNotFoundError,
  GwenWasmError,
  GwenWasmPanicError,
} from "../../core/src/engine/engine-errors.ts";
import { Physics3DPlugin, type Physics3DAPI } from "../src/index";
import { onContact } from "../src/composables/on-contact";
import { createStagedEventBuffer, encodeLocalEvents } from "../src/plugin/event-staging";
import type { CollisionContact } from "../src/types";
import type { GwenEngine } from "@gwenjs/core";
import { engineContext } from "@gwenjs/core/internal";

afterEach(() => {
  engineContext.unset();
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Build a mock WASM event ring buffer for the given events.
 *
 * Matches the Rust `PhysicsCollisionEvent3D` #[repr(C)] layout (16 bytes):
 * [entity_a u32][entity_b u32][flags u32][collider_a_id u16][collider_b_id u16]
 * Absent collider id sentinel: u16::MAX = 0xFFFF.
 */
function buildEventBuffer(
  events: Array<{
    slotA: number;
    slotB: number;
    colliderIdA?: number;
    colliderIdB?: number;
    started: boolean;
  }>,
): ArrayBuffer {
  const EVENT_STRIDE = 16;
  const buf = new ArrayBuffer(events.length * EVENT_STRIDE);
  const view = new DataView(buf);

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const offset = i * EVENT_STRIDE;
    view.setUint32(offset, ev.slotA, true); // entity_a
    view.setUint32(offset + 4, ev.slotB, true); // entity_b
    view.setUint32(offset + 8, ev.started ? 1 : 0, true); // flags
    view.setUint16(offset + 12, ev.colliderIdA ?? 0xffff, true); // collider_a_id
    view.setUint16(offset + 14, ev.colliderIdB ?? 0xffff, true); // collider_b_id
  }

  return buf;
}

function makeEngine(generationFor: (slot: number) => number | undefined = () => 0) {
  const services = new Map<string, unknown>();
  const hookMap = new Map<string, (...args: unknown[]) => unknown>();

  const engine = {
    provide: vi.fn((name: string, value: unknown) => {
      services.set(name, value);
    }),
    inject: vi.fn((name: string) => services.get(name)),
    hooks: {
      hook: vi.fn((name: string, callback: (...args: unknown[]) => unknown) => {
        hookMap.set(name, callback);
        return vi.fn();
      }),
      callHook: vi.fn(),
    },
    getEntityGeneration: vi.fn((slot: number) => generationFor(slot)),
    query: vi.fn(() => []),
    getComponent: vi.fn(),
    isAlive: () => true,
    wasmBridge: null,
    disposables: { add() {} },
    memory: {
      view(desc: { name: string; type: string; ptr: () => number; length: () => number }) {
        let cached: DataView | Float32Array | Uint32Array | null = null;
        return {
          name: desc.name,
          epoch: 0,
          get array() {
            const mem = mockBridge.getLinearMemory();
            if (mem === null) throw new Error("no memory");
            // Unit buffers are replaced in place. Real WASM detaches (byteLength === 0).
            if (cached !== null && cached.byteLength !== 0 && cached.buffer === mem.buffer) {
              return cached;
            }
            const ptr = desc.ptr();
            const length = desc.length();
            if (desc.type === "f32") cached = new Float32Array(mem.buffer, ptr, length);
            else if (desc.type === "u32") cached = new Uint32Array(mem.buffer, ptr, length);
            else cached = new DataView(mem.buffer, ptr, length);
            return cached;
          },
          dispose() {},
        };
      },
    },
  } as unknown as GwenEngine;

  return { engine, services, hookMap };
}

/** An `Error` with the `code` property a wasm-bindgen `Result` throw carries. */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function runFrame(hookMap: Map<string, (...args: unknown[]) => unknown>, dt: number): void {
  hookMap.get("engine:before-update")?.(dt);
  hookMap.get("engine:update")?.();
}

/** Runs `read` when the mock `callHook` emits `physics:collision`. */
function onPhysicsCollision(callHook: unknown, read: () => number, seen: number[]): void {
  if (typeof callHook !== "function" || !("mockImplementation" in callHook)) {
    throw new Error("physics:collision hook is not a mock");
  }
  const install = callHook.mockImplementation;
  if (typeof install !== "function") {
    throw new Error("physics:collision hook is not a mock");
  }
  install.call(callHook, (name: unknown) => {
    if (name !== "physics:collision") return undefined;
    seen.push(read());
    return undefined;
  });
}

describe("Physics3D collision events — WASM backend mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEventCount = 0;
    mockEventsPtr = 0;
    mockMemoryBuffer = null;
    physics3dAddBody.mockReturnValue(true);
    physics3dRemoveBody.mockReturnValue(true);
  });

  function setup() {
    const { engine, services, hookMap } = makeEngine();
    const plugin = Physics3DPlugin();
    engineContext.set(engine, true);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;
    return { plugin, service, engine, hookMap };
  }

  it("getCollisionContacts returns empty array when no events", () => {
    const { service } = setup();
    expect(service.getCollisionContacts()).toHaveLength(0);
  });

  it("reads events from the ring buffer and dispatches the hook", () => {
    const { service, engine, hookMap } = setup();

    service.createBody(1n);
    service.createBody(2n);

    const buf = buildEventBuffer([
      { slotA: 1, slotB: 2, colliderIdA: 0, colliderIdB: 0, started: true },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;
    mockEventsPtr = 0;

    runFrame(hookMap, 1 / 60);

    expect(engine.hooks.callHook).toHaveBeenCalledWith(
      "physics:collision",
      expect.arrayContaining([
        expect.objectContaining({ aColliderId: 0, bColliderId: 0, started: true }),
      ]),
    );
  });

  it("populates getCollisionContacts after onUpdate", () => {
    const { service, hookMap } = setup();

    service.createBody(10n);
    service.createBody(20n);

    const buf = buildEventBuffer([
      { slotA: 10, slotB: 20, started: true },
      { slotA: 10, slotB: 20, started: false },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 2;

    runFrame(hookMap, 1 / 60);

    const contacts = service.getCollisionContacts();
    expect(contacts).toHaveLength(2);
    expect(contacts[0].started).toBe(true);
    expect(contacts[1].started).toBe(false);

    // A later frame with no events must not keep the previous contacts.
    // `eventView` clears them before decode (`packages/physics3d/src/plugin/index.ts:467`).
    mockEventCount = 0;
    runFrame(hookMap, 1 / 60);
    expect(service.getCollisionContacts()).toHaveLength(0);
  });

  it("getCollisionContacts is empty inside physics:collision handlers and full after the frame", () => {
    const { service, engine, hookMap } = setup();
    service.createBody(10n);
    service.createBody(20n);
    const during: number[] = [];
    onPhysicsCollision(engine.hooks.callHook, () => service.getCollisionContacts().length, during);

    const buf = buildEventBuffer([{ slotA: 10, slotB: 20, started: true }]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;
    try {
      // A frame that stores contacts, then a second frame whose handler must still see [].
      // `eventView` clears the list before dispatch (`packages/physics3d/src/plugin/index.ts:467`).
      // `onContacts` fills it after `physics:collision` (`packages/physics-core/src/plugin.ts:145`).
      runFrame(hookMap, 1 / 60);
      expect(service.getCollisionContacts()).toHaveLength(1);
      runFrame(hookMap, 1 / 60);
      expect(during).toEqual([0, 0]);
      const contacts = service.getCollisionContacts();
      expect(contacts).toHaveLength(1);
      expect(contacts[0]?.started).toBe(true);
    } finally {
      if (
        "mockReset" in engine.hooks.callHook &&
        typeof engine.hooks.callHook.mockReset === "function"
      ) {
        engine.hooks.callHook.mockReset();
      }
    }
  });

  it("does not dispatch hook when contact list is empty", () => {
    const { engine, hookMap } = setup();

    mockEventCount = 0;
    runFrame(hookMap, 1 / 60);

    expect(engine.hooks.callHook).not.toHaveBeenCalledWith("physics:collision", expect.anything());
  });

  it("calls physics3d_consume_events after reading", () => {
    const { service, engine, hookMap } = setup();

    service.createBody(5n);
    service.createBody(6n);

    const seen: CollisionContact[] = [];
    onContact((contact) => {
      seen.push(contact);
    });

    // A consume that wipes the ring must not erase a payload already copied.
    physics3dConsumeEvents.mockImplementation(() => {
      mockEventCount = 0;
      if (mockMemoryBuffer !== null) new Uint8Array(mockMemoryBuffer).fill(0);
    });

    const buf = buildEventBuffer([
      { slotA: 5, slotB: 6, colliderIdA: 11, colliderIdB: 22, started: true },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;

    try {
      runFrame(hookMap, 1 / 60);

      expect(physics3dConsumeEvents).toHaveBeenCalledTimes(1);
      const contact = {
        entityA: 5n,
        entityB: 6n,
        aColliderId: 11,
        bColliderId: 22,
        started: true,
      };
      expect(engine.hooks.callHook).toHaveBeenCalledWith("physics:collision", [
        expect.objectContaining(contact),
      ]);
      expect(seen).toEqual([expect.objectContaining(contact)]);
    } finally {
      physics3dConsumeEvents.mockImplementation(() => undefined);
    }
  });

  it("a rejected physics3d_consume_events leaves the update hook as GwenWasmError", () => {
    const { service, hookMap } = setup();
    service.createBody(5n);
    service.createBody(6n);
    mockMemoryBuffer = buildEventBuffer([{ slotA: 5, slotB: 6, started: true }]);
    mockEventCount = 1;
    const rejected = codedError(
      "PHYSICS3D:NOT_INITIALIZED",
      "the physics3d world is not initialised",
    );
    physics3dConsumeEvents.mockImplementationOnce(() => {
      throw rejected;
    });

    let caught: unknown;
    try {
      runFrame(hookMap, 1 / 60);
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GwenWasmError);
    if (!(caught instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
    expect(caught.code).toBe("PHYSICS3D:NOT_INITIALIZED");
    expect(caught.exportName).toBe("physics3d_consume_events");
    expect(caught.cause).toBe(rejected);
  });

  it("a rejected physics3d_step leaves before-update as GwenWasmError", () => {
    const { hookMap } = setup();
    const rejected = codedError(
      "PHYSICS3D:NOT_INITIALIZED",
      "the physics3d world is not initialised",
    );
    physics3dStep.mockImplementationOnce(() => {
      throw rejected;
    });

    let caught: unknown;
    try {
      runFrame(hookMap, 1 / 60);
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GwenWasmError);
    if (!(caught instanceof GwenWasmError)) throw new Error("expected GwenWasmError");
    expect(caught.code).toBe("PHYSICS3D:NOT_INITIALIZED");
    expect(caught.exportName).toBe("physics3d_step");
  });

  it("a physics3d_step trap stays GwenWasmPanicError", () => {
    const { hookMap } = setup();
    physics3dStep.mockImplementationOnce(() => {
      throw new WebAssembly.RuntimeError("unreachable");
    });

    let caught: unknown;
    try {
      runFrame(hookMap, 1 / 60);
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GwenWasmPanicError);
    if (!(caught instanceof GwenWasmPanicError)) throw new Error("expected GwenWasmPanicError");
    expect(caught.exportName).toBe("physics3d_step");
  });

  it("parses absent collider ids as undefined", () => {
    const { service, hookMap } = setup();

    service.createBody(7n);
    service.createBody(8n);

    const buf = buildEventBuffer([
      { slotA: 7, slotB: 8, colliderIdA: undefined, colliderIdB: undefined, started: true },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;

    runFrame(hookMap, 1 / 60);

    const contacts = service.getCollisionContacts();
    expect(contacts[0].aColliderId).toBeUndefined();
    expect(contacts[0].bColliderId).toBeUndefined();
  });

  it("updates sensor state from events with collider ids", () => {
    const { service, engine, hookMap } = setup();

    service.createBody(11n);
    service.createBody(12n);

    const sensorId = 0xf007;
    const buf = buildEventBuffer([
      { slotA: 11, slotB: 12, colliderIdA: sensorId, colliderIdB: 100, started: true },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;

    runFrame(hookMap, 1 / 60);

    // Sensor state for entity 11 (created as bigint 11n via the contacts)
    // Since we're in WASM mode and entity ids resolve through createEntityId,
    // we check that the sensor hook was called
    expect(engine.hooks.callHook).toHaveBeenCalledWith(
      "physics:sensor:changed",
      expect.anything(), // entityId
      sensorId,
      expect.objectContaining({ isActive: true, contactCount: 1 }),
    );
  });

  it("dispatches sensor:changed when sensor transitions to inactive", () => {
    const { service, engine, hookMap } = setup();

    service.createBody(13n);
    service.createBody(14n);

    const sensorId = 0xf007;

    // First: start contact
    {
      const buf = buildEventBuffer([
        { slotA: 13, slotB: 14, colliderIdA: sensorId, colliderIdB: 0, started: true },
      ]);
      mockMemoryBuffer = buf;
      mockEventCount = 1;
      runFrame(hookMap, 1 / 60);
    }

    vi.clearAllMocks();

    // Second: end contact
    {
      const buf = buildEventBuffer([
        { slotA: 13, slotB: 14, colliderIdA: sensorId, colliderIdB: 0, started: false },
      ]);
      mockMemoryBuffer = buf;
      mockEventCount = 1;
      runFrame(hookMap, 1 / 60);
    }

    expect(engine.hooks.callHook).toHaveBeenCalledWith(
      "physics:sensor:changed",
      expect.anything(),
      sensorId,
      expect.objectContaining({ isActive: false }),
    );
  });

  it("getCollisionEventMetrics reflects the number of events read this frame", () => {
    const { service, hookMap } = setup();

    service.createBody(30n);
    service.createBody(31n);

    expect(service.getCollisionEventMetrics().eventCount).toBe(0);

    const buf = buildEventBuffer([
      { slotA: 30, slotB: 31, started: true },
      { slotA: 30, slotB: 31, started: false },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 2;

    runFrame(hookMap, 1 / 60);

    expect(service.getCollisionEventMetrics().eventCount).toBe(2);
  });

  it("calls per-entity collision callbacks", () => {
    const callback = vi.fn();

    const { service, engine, hookMap } = setup();
    // Manually add a callback for slot 20
    service.createBody(20n, {
      colliders: [{ shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } }],
    });
    service.createBody(21n);

    // Directly call the prefab handler to register callback for entity 20
    const prefabHandler = (engine as any).hooks.hook.mock.calls.find(
      ([name]: [string]) => name === "prefab:instantiate",
    )?.[1];
    if (prefabHandler) {
      prefabHandler(20n, { physics3d: { body: {}, onCollision: callback } });
    }

    const buf = buildEventBuffer([{ slotA: 20, slotB: 21, started: true }]);
    mockMemoryBuffer = buf;
    mockEventCount = 1;

    runFrame(hookMap, 1 / 60);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(
      expect.anything(), // entityA
      expect.anything(), // entityB
      expect.objectContaining({ started: true }),
    );
  });

  it("getCollisionContacts respects the max option", () => {
    const { service, hookMap } = setup();

    service.createBody(40n);
    service.createBody(41n);
    service.createBody(42n);

    const buf = buildEventBuffer([
      { slotA: 40, slotB: 41, started: true },
      { slotA: 40, slotB: 42, started: true },
      { slotA: 41, slotB: 42, started: false },
    ]);
    mockMemoryBuffer = buf;
    mockEventCount = 3;

    runFrame(hookMap, 1 / 60);

    // Without max: all 3 contacts returned
    expect(service.getCollisionContacts()).toHaveLength(3);

    // With max: only the first 2 contacts returned
    const capped = service.getCollisionContacts({ max: 2 });
    expect(capped).toHaveLength(2);
    expect(capped[0].started).toBe(true);
    expect(capped[1].started).toBe(true);

    // max of 0 returns empty array
    expect(service.getCollisionContacts({ max: 0 })).toHaveLength(0);

    // max larger than available contacts returns all
    expect(service.getCollisionContacts({ max: 100 })).toHaveLength(3);
  });

  it("reports a sensor transition when the other side of the contact has no owner", () => {
    const { service, engine, hookMap } = setup();
    const owned = 7n;
    service.createBody(owned);
    service.addCollider(owned, {
      colliderId: 0xf007,
      isSensor: true,
      shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
    });

    mockMemoryBuffer = buildEventBuffer([
      { slotA: 7, slotB: 8, colliderIdA: 0xf007, started: true },
    ]);
    mockEventCount = 1;

    runFrame(hookMap, 1 / 60);

    expect(engine.hooks.callHook).toHaveBeenCalledWith("physics:sensor:changed", owned, 0xf007, {
      contactCount: 1,
      isActive: true,
    });
  });
});

describe("Physics3D collision events — local mode", () => {
  it("getCollisionContacts returns empty array in local mode", () => {
    // Override the mock bridge for this test to remove physics3d_add_body,
    // which forces the plugin into local simulation mode.
    mockBridge.getPhysicsBridge.mockReturnValueOnce({
      ...withSetupExports({}),
      physics3d_init: vi.fn(),
      physics3d_step: vi.fn(),
      // Intentionally no physics3d_add_body — forces local backend mode
    } as any);

    const { engine, services, hookMap } = makeEngine();
    const plugin = Physics3DPlugin();
    engineContext.set(engine, true);
    plugin.setup(engine);
    const service = services.get("physics3d") as Physics3DAPI;

    // No events should exist in local mode — ring buffer is never consulted
    mockEventCount = 0;
    runFrame(hookMap, 1 / 60);

    expect(service.getCollisionContacts()).toHaveLength(0);

    // Checks the encoder and the shared decode, not the local frame (packages/physics3d/tests/fallback.test.ts:118, :184, :464).
    // The public collider path always stores a numeric id
    // (`packages/physics3d/src/plugin/collider-management.ts:387`).
    // An absent id is what `encodeLocalEvents` writes as 0xffff
    // (`packages/physics3d/src/plugin/event-staging.ts:61`). The shared update
    // then omits that sentinel (`packages/physics-core/src/events.ts:31`,
    // `packages/physics-core/src/plugin.ts:130`).
    const staged = createStagedEventBuffer();
    encodeLocalEvents(staged, [
      { slotA: 7, slotB: 8, aColliderId: undefined, bColliderId: undefined, started: true },
    ]);
    const delivered = makeEngine();
    engineContext.set(delivered.engine, true);
    Physics3DPlugin().setup(delivered.engine);
    const deliveredService = delivered.services.get("physics3d") as Physics3DAPI;
    deliveredService.createBody(7n);
    deliveredService.createBody(8n);
    const seen: CollisionContact[] = [];
    onContact((contact) => {
      seen.push(contact);
    });
    mockMemoryBuffer = staged.view.buffer;
    mockEventsPtr = 0;
    mockEventCount = staged.count;
    try {
      runFrame(delivered.hookMap, 1 / 60);
      const contact = { entityA: 7n, entityB: 8n, started: true };
      const contacts = deliveredService.getCollisionContacts();
      expect(contacts[0]?.aColliderId).toBeUndefined();
      expect(contacts[0]?.bColliderId).toBeUndefined();
      expect(contacts).toEqual([contact]);
      expect(seen[0]?.aColliderId).toBeUndefined();
      expect(seen[0]?.bColliderId).toBeUndefined();
      expect(seen).toEqual([contact]);
      expect(delivered.engine.hooks.callHook).toHaveBeenCalledWith("physics:collision", [contact]);
    } finally {
      mockEventCount = 0;
      mockMemoryBuffer = null;
    }
  });
});
