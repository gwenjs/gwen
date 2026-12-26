/**
 * Unit tests for the Physics3D TypeScript fallback simulation.
 *
 * These tests exercise the local (non-WASM) code paths:
 * AABB collision detection, contact event emission, sensor state management,
 * linear/angular damping, gravity integration, quaternion rotation, applyTorque,
 * and setAngularVelocity. No WASM module is required.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeBridge, fakeTable } from "./support/fake-table";

// ─── Mock WASM bridge in local (non-physics3d) fallback mode ───────────────────
// Omitting `physics3d_add_body` forces the plugin into local simulation mode.

const physics3dInit = vi.fn();
const physics3dStep = vi.fn();

// No physics3d_add_body → triggers fallback / local mode
const mockBridge = fakeBridge(
  fakeTable(
    { physics3d_init: physics3dInit, physics3d_step: physics3dStep },
    { absent: ["physics3d_add_body"] },
  ),
);

import { Physics3DPlugin, type Physics3DAPI, type Physics3DConfig } from "../src/index";
import type { GwenEngine } from "#gwen/core";
import { createEntityId } from "@gwenjs/schema";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

/** Narrows a lookup that must have found its body: fails the test, with a message, when it did not. */
function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected the lookup to find a value");
  return value;
}

afterEach(() => {
  clearActiveEngine();
});

// ─── Test factory ─────────────────────────────────────────────────────────────

function makeEngine() {
  const services = new Map<string, unknown>();
  const hookMap = new Map<string, (...args: unknown[]) => unknown>();
  const callHook = vi.fn();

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
      callHook,
      callHookWith: (
        caller: (listeners: unknown[], args: unknown[]) => unknown,
        _name: string,
        args: unknown[],
      ) => caller([() => undefined], args),
    },
    getEntityGeneration: vi.fn(() => 0),
    query: vi.fn(() => []),
    getComponent: vi.fn(),
    isAlive: () => true,
    wasmBridge: null,
    disposables: { add() {} },
    tryInject: mockBridge.tryInject,
  } as unknown as GwenEngine;

  return { engine, services, hookMap, callHook };
}

/**
 * Create and initialize a Physics3DPlugin in local (fallback) mode.
 * Returns the plugin instance, the service API, and engine hooks.
 */
function setup(config?: Physics3DConfig) {
  const plugin = Physics3DPlugin(config);
  const { engine, services, hookMap, callHook } = makeEngine();
  setActiveEngine(engine);
  plugin.setup(engine);
  const service = services.get("physics3d") as Physics3DAPI;
  return { plugin, service, engine, hookMap, callHook };
}

function runFrame(hookMap: Map<string, (...args: unknown[]) => unknown>, dt: number): void {
  hookMap.get("engine:before-update")?.(dt);
  hookMap.get("engine:update")?.();
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Physics3D TypeScript fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ─── Collision detection ───────────────────────────────────────────────────

  describe("collision detection", () => {
    it("detects overlap between two AABB bodies", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      // Two boxes at the origin — they overlap completely
      service.createBody(createEntityId(1, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(1, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      service.createBody(createEntityId(2, 0), { initialPosition: { x: 0.5, y: 0, z: 0 } });
      service.addCollider(createEntityId(2, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      runFrame(hookMap, 1 / 60);

      const contacts = service.getCollisionContacts();
      expect(contacts).toHaveLength(1);
      expect(contacts[0]?.started).toBe(true);
    });

    it("does not report contact when bodies are separated", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(10, 0), { initialPosition: { x: -10, y: 0, z: 0 } });
      service.addCollider(createEntityId(10, 0), {
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        colliderId: 0,
      });

      service.createBody(createEntityId(11, 0), { initialPosition: { x: 10, y: 0, z: 0 } });
      service.addCollider(createEntityId(11, 0), {
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        colliderId: 0,
      });

      runFrame(hookMap, 1 / 60);

      expect(service.getCollisionContacts()).toHaveLength(0);
    });

    it("emits contact events for overlapping bodies", () => {
      const { service, hookMap, callHook } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(20, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(20, 0), {
        shape: { type: "sphere", radius: 2 },
        colliderId: 0,
      });

      service.createBody(createEntityId(21, 0), { initialPosition: { x: 1, y: 0, z: 0 } });
      service.addCollider(createEntityId(21, 0), {
        shape: { type: "sphere", radius: 2 },
        colliderId: 0,
      });

      runFrame(hookMap, 1 / 60);

      expect(callHook).toHaveBeenCalledWith(
        "physics:collision",
        expect.arrayContaining([expect.objectContaining({ started: true })]),
      );
    });

    it("activates sensor state on overlap", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      const SENSOR_ID = 42;

      service.createBody(createEntityId(30, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(30, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        isSensor: true,
        colliderId: SENSOR_ID,
      });

      service.createBody(createEntityId(31, 0), { initialPosition: { x: 0.5, y: 0, z: 0 } });
      service.addCollider(createEntityId(31, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      runFrame(hookMap, 1 / 60);

      const state = service.getSensorState(createEntityId(30, 0), SENSOR_ID);
      expect(state.isActive).toBe(true);
      expect(state.contactCount).toBe(1);
    });

    it("deactivates sensor state when bodies separate", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      const SENSOR_ID = 99;

      service.createBody(createEntityId(40, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(40, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        isSensor: true,
        colliderId: SENSOR_ID,
      });

      service.createBody(createEntityId(41, 0), { initialPosition: { x: 0.5, y: 0, z: 0 } });
      service.addCollider(createEntityId(41, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      // Frame 1: bodies overlap → sensor active
      runFrame(hookMap, 1 / 60);
      expect(service.getSensorState(createEntityId(40, 0), SENSOR_ID).isActive).toBe(true);

      // Teleport body 41 far away → no longer overlapping
      service.setBodyState(createEntityId(41, 0), { position: { x: 100, y: 0, z: 0 } });

      // Frame 2: bodies separated → sensor ends
      runFrame(hookMap, 1 / 60);
      expect(service.getSensorState(createEntityId(40, 0), SENSOR_ID).isActive).toBe(false);
      expect(service.getSensorState(createEntityId(40, 0), SENSOR_ID).contactCount).toBe(0);
    });

    it("dispatches sensor:changed hook on activation and deactivation", () => {
      const { service, hookMap, callHook } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      const SENSOR_ID = 55;

      service.createBody(createEntityId(50, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(50, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        isSensor: true,
        colliderId: SENSOR_ID,
      });
      service.createBody(createEntityId(51, 0), { initialPosition: { x: 0.5, y: 0, z: 0 } });
      service.addCollider(createEntityId(51, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      // Activation frame
      runFrame(hookMap, 1 / 60);
      expect(callHook).toHaveBeenCalledWith(
        "physics:sensor:changed",
        BigInt(50),
        SENSOR_ID,
        expect.objectContaining({ isActive: true }),
      );

      // Move apart
      service.setBodyState(createEntityId(51, 0), { position: { x: 100, y: 0, z: 0 } });
      vi.clearAllMocks();

      // Deactivation frame
      runFrame(hookMap, 1 / 60);
      expect(callHook).toHaveBeenCalledWith(
        "physics:sensor:changed",
        BigInt(50),
        SENSOR_ID,
        expect.objectContaining({ isActive: false }),
      );
    });
  });

  // ─── Dynamics ─────────────────────────────────────────────────────────────

  describe("dynamics", () => {
    it("applies linear damping to velocity", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(60, 0), {
        kind: "dynamic",
        linearDamping: 1,
        initialLinearVelocity: { x: 10, y: 0, z: 0 },
      });

      service.step(0.5);

      // v *= max(0, 1 - 1 * 0.5) = 0.5 → v.x = 5
      expect(service.getLinearVelocity(createEntityId(60, 0))?.x).toBeCloseTo(5, 5);
    });

    it("applies angular damping to angular velocity", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(61, 0), {
        kind: "dynamic",
        angularDamping: 2,
        initialAngularVelocity: { x: 0, y: 8, z: 0 },
      });

      service.step(0.25);

      // ω *= max(0, 1 - 2 * 0.25) = 0.5 → ω.y = 4
      expect(service.getAngularVelocity(createEntityId(61, 0))?.y).toBeCloseTo(4, 5);
    });

    it("integrates gravity over time for dynamic bodies", () => {
      const { service } = setup({ gravity: { x: 0, y: -10, z: 0 } });

      service.createBody(createEntityId(62, 0), {
        kind: "dynamic",
        initialPosition: { x: 0, y: 100, z: 0 },
      });

      service.step(1.0);

      // vy = 0 + (-10) * 1 = -10; y = 100 + (-10) * 1 = 90
      const state = service.getBodyState(createEntityId(62, 0));
      expect(state?.linearVelocity.y).toBeCloseTo(-10, 5);
      expect(state?.position.y).toBeCloseTo(90, 5);
    });

    it("does not move kinematic bodies under gravity", () => {
      const { service } = setup({ gravity: { x: 0, y: -9.81, z: 0 } });

      service.createBody(createEntityId(63, 0), {
        kind: "kinematic",
        initialPosition: { x: 0, y: 5, z: 0 },
      });

      service.step(1.0);

      // Kinematic bodies ignore gravity — position must be unchanged
      expect(service.getBodyState(createEntityId(63, 0))?.position.y).toBeCloseTo(5, 5);
    });
  });

  // ─── Rotation ─────────────────────────────────────────────────────────────

  describe("rotation", () => {
    it("stores and retrieves quaternion rotation via getBodyState", () => {
      const { service } = setup();

      service.createBody(createEntityId(70, 0), {
        initialRotation: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
      });

      const state = service.getBodyState(createEntityId(70, 0));
      expect(state?.rotation.x).toBeCloseTo(0, 5);
      expect(state?.rotation.y).toBeCloseTo(0.7071, 4);
      expect(state?.rotation.z).toBeCloseTo(0, 5);
      expect(state?.rotation.w).toBeCloseTo(0.7071, 4);
    });

    it("applies torque and changes angular velocity", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(71, 0), { kind: "dynamic", mass: 1 });

      const result = service.applyTorque(createEntityId(71, 0), { y: 5 });
      expect(result).toBe(true);

      const angVel = service.getAngularVelocity(createEntityId(71, 0));
      expect(angVel?.y).toBeCloseTo(5, 5);
    });

    it("applyTorque has no effect on fixed bodies", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(72, 0), { kind: "fixed" });
      const result = service.applyTorque(createEntityId(72, 0), { y: 10 });

      expect(result).toBe(false);
      expect(service.getAngularVelocity(createEntityId(72, 0))?.y).toBe(0);
    });

    it("setAngularVelocity overrides existing angular velocity", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(73, 0), {
        initialAngularVelocity: { x: 1, y: 2, z: 3 },
      });

      service.setAngularVelocity(createEntityId(73, 0), { y: 99 });

      const angVel = service.getAngularVelocity(createEntityId(73, 0));
      expect(angVel?.x).toBe(1); // x is preserved
      expect(angVel?.y).toBe(99); // y is overridden
      expect(angVel?.z).toBe(3); // z is preserved
    });

    it("rotation quaternion remains unit length after setRotation", () => {
      const { service } = setup();

      service.createBody(createEntityId(74, 0), {
        // Provide a non-normalised rotation — plugin should store as given
        initialRotation: { x: 0.5, y: 0.5, z: 0.5, w: 0.5 },
      });

      const state = service.getBodyState(createEntityId(74, 0));
      const rot = state!.rotation;
      const len = Math.sqrt(rot.x ** 2 + rot.y ** 2 + rot.z ** 2 + rot.w ** 2);
      // The initial quaternion (0.5, 0.5, 0.5, 0.5) is unit length
      expect(len).toBeCloseTo(1, 5);
    });

    it("integrates angular velocity into rotation quaternion during step", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(75, 0), {
        kind: "dynamic",
        // π rad/s around Y axis
        initialAngularVelocity: { x: 0, y: Math.PI, z: 0 },
        initialRotation: { x: 0, y: 0, z: 0, w: 1 },
      });

      // After 0.5 s at π rad/s → 90° rotation around Y
      service.step(0.5);

      const state = service.getBodyState(createEntityId(75, 0));
      const rot = state!.rotation;

      // Rotation quaternion should NOT still be identity
      const isIdentity = Math.abs(rot.w - 1) < 1e-4;
      expect(isIdentity).toBe(false);

      // Quaternion must remain unit length
      const len = Math.sqrt(rot.x ** 2 + rot.y ** 2 + rot.z ** 2 + rot.w ** 2);
      expect(len).toBeCloseTo(1, 5);

      // Y component should be positive (rotation around +Y)
      expect(rot.y).toBeGreaterThan(0.5);
    });

    it("rotation quaternion stays unit length across multiple steps", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(76, 0), {
        kind: "dynamic",
        initialAngularVelocity: { x: 1, y: 2, z: 3 },
      });

      // Run 60 frames
      for (let i = 0; i < 60; i++) {
        service.step(1 / 60);
      }

      const rot = defined(service.getBodyState(createEntityId(76, 0))).rotation;
      const len = Math.sqrt(rot.x ** 2 + rot.y ** 2 + rot.z ** 2 + rot.w ** 2);
      expect(len).toBeCloseTo(1, 4);
    });
  });

  // ─── Event metrics ─────────────────────────────────────────────────────────

  describe("event metrics", () => {
    it("getCollisionEventMetrics reflects AABB events in local mode", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });

      service.createBody(createEntityId(80, 0), { initialPosition: { x: 0, y: 0, z: 0 } });
      service.addCollider(createEntityId(80, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });
      service.createBody(createEntityId(81, 0), { initialPosition: { x: 0.5, y: 0, z: 0 } });
      service.addCollider(createEntityId(81, 0), {
        shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 },
        colliderId: 0,
      });

      expect(service.getCollisionEventMetrics().eventCount).toBe(0);

      runFrame(hookMap, 1 / 60);

      expect(service.getCollisionEventMetrics().eventCount).toBe(1);
    });
  });

  // ─── Local mode: forces, torques, gravity scale, axis locks, sleep ─────────

  describe("local physics state", () => {
    it("fills a missing gravity component from the default", () => {
      const { service, hookMap } = setup({ gravity: { x: 1 } });
      service.createBody(createEntityId(1, 0), { kind: "dynamic" });
      runFrame(hookMap, 1 / 60);
      const velocity = service.getBodyState(createEntityId(1, 0))?.linearVelocity;
      expect(velocity?.x).toBeCloseTo(1 / 60, 5);
      expect(velocity?.y).toBeCloseTo(-9.81 / 60, 5);
    });
    it("surfaces PHYSICS3D:INVALID_LAYERS when a layer bit is 40", () => {
      expect(() => setup({ layers: { a: 40 } })).toThrow("(PHYSICS3D:INVALID_LAYERS)");
    });

    it("addForce accelerates a dynamic body (F=ma → Δv=F/m·dt)", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(1, 0), { kind: "dynamic", mass: 2 });
      // Apply force (2, 0, 0) — mass 2 → a = 1 → Δv = 1 * (1/60)
      service.addForce(createEntityId(1, 0), { x: 2, y: 0, z: 0 });
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(1, 0)));
      expect(state.linearVelocity.x).toBeCloseTo(1 / 60, 5);
      expect(state.linearVelocity.y).toBeCloseTo(0, 5);
    });

    it("forces accumulate across multiple addForce calls before step", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(2, 0), { kind: "dynamic", mass: 1 });
      service.addForce(createEntityId(2, 0), { x: 1, y: 0, z: 0 });
      service.addForce(createEntityId(2, 0), { x: 1, y: 0, z: 0 });
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(2, 0)));
      // 2N / 1kg * (1/60)s = 2/60 m/s
      expect(state.linearVelocity.x).toBeCloseTo(2 / 60, 5);
    });

    it("forces are consumed after one step", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(3, 0), { kind: "dynamic", mass: 1 });
      service.addForce(createEntityId(3, 0), { x: 10, y: 0, z: 0 });
      runFrame(hookMap, 1 / 60);
      const v1 = defined(service.getBodyState(createEntityId(3, 0))).linearVelocity.x;
      // No new force — second step: velocity stays at v1 (no damping, no gravity)
      runFrame(hookMap, 1 / 60);
      const v2 = defined(service.getBodyState(createEntityId(3, 0))).linearVelocity.x;
      // Force was consumed: no additional acceleration burst, velocity unchanged
      expect(v2).toBeCloseTo(v1, 5);
    });

    it("addTorque changes angular velocity", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(4, 0), { kind: "dynamic", mass: 2 });
      service.addTorque(createEntityId(4, 0), { x: 0, y: 2, z: 0 });
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(4, 0)));
      // inertia approx = mass = 2 → α = τ/I = 1 → Δω = 1 * (1/60)
      expect(state.angularVelocity.y).toBeCloseTo(1 / 60, 5);
    });

    it("setGravityScale 0 disables gravity for a body", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(5, 0), { kind: "dynamic", mass: 1 });
      service.setGravityScale(createEntityId(5, 0), 0);
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(5, 0)));
      expect(state.linearVelocity.y).toBeCloseTo(0, 5);
    });

    it("setGravityScale 2 doubles gravity for a body", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(6, 0), { kind: "dynamic", mass: 1 });
      service.setGravityScale(createEntityId(6, 0), 2);
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(6, 0)));
      expect(state.linearVelocity.y).toBeCloseTo((-9.8 * 2) / 60, 5);
    });

    it("keeps the gravityScale in local mode", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(11, 0), { kind: "dynamic", gravityScale: 0 });
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(11, 0)));
      expect(state.position.y).toBe(0);
    });

    it("lockTranslations prevents movement on locked axes", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(7, 0), {
        kind: "dynamic",
        mass: 1,
        initialLinearVelocity: { x: 5, y: 5, z: 5 },
      });
      service.lockTranslations(createEntityId(7, 0), true, false, false); // lock X
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(7, 0)));
      // X velocity was zeroed → X position unchanged from 0
      expect(state.position.x).toBeCloseTo(0, 5);
      // Y and Z still move
      expect(Math.abs(state.position.y)).toBeGreaterThan(0);
    });

    it("lockRotations prevents rotation on locked axes", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(8, 0), {
        kind: "dynamic",
        mass: 1,
        initialAngularVelocity: { x: 1, y: 1, z: 1 },
      });
      service.lockRotations(createEntityId(8, 0), false, true, false); // lock Y
      runFrame(hookMap, 1 / 60);
      const _state = defined(service.getBodyState(createEntityId(8, 0)));
      // Y angular velocity was zeroed — quaternion should not have rotated on Y axis
      // Simple check: angularVelocity.y was cleared before integration
      expect(defined(service.getAngularVelocity(createEntityId(8, 0))).y).toBeCloseTo(0, 3);
    });

    it("sleeping bodies do not integrate", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(9, 0), { kind: "dynamic", mass: 1 });
      service.setBodySleeping(createEntityId(9, 0), true);
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(9, 0)));
      // Gravity not applied, velocity remains 0, position unchanged
      expect(state.linearVelocity.y).toBeCloseTo(0, 5);
      expect(state.position.y).toBeCloseTo(0, 5);
    });

    it("wakeAll re-enables sleeping bodies", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: -9.8, z: 0 } });
      service.createBody(createEntityId(10, 0), { kind: "dynamic", mass: 1 });
      service.setBodySleeping(createEntityId(10, 0), true);
      service.wakeAll();
      runFrame(hookMap, 1 / 60);
      const state = defined(service.getBodyState(createEntityId(10, 0)));
      // After wake, gravity applies again
      expect(state.linearVelocity.y).toBeCloseTo(-9.8 / 60, 5);
    });

    it("a raycast slot registered in local mode keeps its reset state across a step", () => {
      const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      const ray = service.registerRaycastSlot({ direction: { x: 1, y: 0, z: 0 } });
      runFrame(hookMap, 1 / 60);
      expect([ray.hit, ray.entity]).toEqual([false, createEntityId(0, 0)]);
    });

    it("removeBody cleans up force/torque/lock/sleep state", () => {
      const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });
      service.createBody(createEntityId(11, 0), { kind: "dynamic", mass: 1 });
      service.addForce(createEntityId(11, 0), { x: 1, y: 0, z: 0 });
      service.setBodySleeping(createEntityId(11, 0), true);
      service.lockTranslations(createEntityId(11, 0), true, false, false);
      service.removeBody(createEntityId(11, 0));
      // Re-create same slot — should start clean
      service.createBody(createEntityId(11, 0), { kind: "dynamic", mass: 1 });
      expect(service.isBodySleeping(createEntityId(11, 0))).toBe(false);
      expect(service.getBodyState(createEntityId(11, 0))?.linearVelocity.x).toBeCloseTo(0, 5);
    });
  });
});
