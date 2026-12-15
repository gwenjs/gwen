import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fakeBridge, fakeTable } from "./support/fake-table";
import { GwenError, createEntityId, type EntityId } from "@gwenjs/schema";

const physics3dInit = vi.fn();
const physics3dStep = vi.fn();

const mockBridge = fakeBridge(
  fakeTable(
    { physics3d_init: physics3dInit, physics3d_step: physics3dStep },
    { absent: ["physics3d_add_body"] },
  ),
);

import { PhysicsStaleEntityError } from "@gwenjs/physics-core";
import { Physics3DPlugin, type Physics3DAPI, type Physics3DConfig } from "../src/index";
import { createEngine } from "@gwenjs/core/node";
import { type GwenEngine } from "#gwen/core";
import { clearActiveEngine, setActiveEngine } from "@gwenjs/core/testing";

afterEach(() => {
  clearActiveEngine();
});

describe("Physics3D entity API (foundation)", () => {
  beforeEach(() => {
    physics3dInit.mockReset();
    physics3dStep.mockReset();
  });

  function setup(config?: Physics3DConfig, options?: { isAlive?: (id: EntityId) => boolean }) {
    const plugin = Physics3DPlugin(config);

    const services = new Map<string, unknown>();
    const hookMap = new Map<string, (...args: unknown[]) => unknown>();
    const offSpy = vi.fn();

    const engine = {
      provide: vi.fn((name: string, value: unknown) => {
        services.set(name, value);
      }),
      inject: vi.fn((name: string) => services.get(name)),
      hooks: {
        hook: vi.fn((name: string, callback: (...args: unknown[]) => unknown) => {
          hookMap.set(name, callback);
          return offSpy;
        }),
        callHook: vi.fn(),
      },
      isAlive: options?.isAlive ?? (() => true),
      getEntityGeneration: vi.fn(() => 0),
      query: vi.fn(() => []),
      getComponent: vi.fn(),
      wasmBridge: null,
      disposables: { add() {} },
      tryInject: mockBridge.tryInject,
    } as unknown as GwenEngine;

    setActiveEngine(engine);
    plugin.setup(engine);

    const service = services.get("physics3d") as Physics3DAPI;
    if (!service) {
      throw new Error("physics3d service not registered");
    }

    return { plugin, service, hookMap, offSpy };
  }

  it("creates/replaces/removes entity-attached bodies", () => {
    const { service } = setup();

    expect(service.getBodyCount()).toBe(0);

    const a = service.createBody(createEntityId(1, 0), { kind: "dynamic" });
    expect(service.hasBody(createEntityId(1, 0))).toBe(true);
    expect(service.getBodyCount()).toBe(1);
    expect(a.entityId).toBe(createEntityId(1, 0));

    const b = service.createBody(createEntityId(1, 0), { kind: "fixed" });
    expect(b.bodyId).toBeGreaterThan(a.bodyId);
    expect(service.getBodyCount()).toBe(1);
    expect(service.getBodyKind(createEntityId(1, 0))).toBe("fixed");

    expect(service.removeBody(createEntityId(1, 0))).toBe(true);
    expect(service.removeBody(createEntityId(1, 0))).toBe(false);
    expect(service.hasBody(createEntityId(1, 0))).toBe(false);
    expect(service.getBodyKind(createEntityId(1, 0))).toBeUndefined();
    expect(service.getBodyState(createEntityId(1, 0))).toBeUndefined();
    expect(service.getBodyCount()).toBe(0);
  });

  it("throws GwenError when createBody receives a number id", () => {
    const { service } = setup();
    const loose: { createBody(entityId: unknown): unknown } = service;
    expect(() => {
      loose.createBody(1);
    }).toThrow(GwenError);
    expect(service.getBodyCount()).toBe(0);
  });

  it("can update body kind at runtime", () => {
    const { service } = setup();
    service.createBody(createEntityId(13, 0), { kind: "dynamic" });

    expect(service.getBodyKind(createEntityId(13, 0))).toBe("dynamic");
    expect(service.setBodyKind(createEntityId(13, 0), "kinematic")).toBe(true);
    expect(service.getBodyKind(createEntityId(13, 0))).toBe("kinematic");
    expect(service.setBodyKind(createEntityId(13, 0), "fixed")).toBe(true);
    expect(service.getBodyKind(createEntityId(13, 0))).toBe("fixed");
  });

  it("setBodyKind returns false for missing body", () => {
    const { service } = setup();
    expect(service.setBodyKind(createEntityId(404, 0), "dynamic")).toBe(false);
  });

  it("returns body state snapshot with defaults and custom initial values", () => {
    const { service } = setup();

    service.createBody(createEntityId(2, 0));
    const defaultState = service.getBodyState(createEntityId(2, 0));
    expect(defaultState).toEqual({
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    });

    service.createBody(createEntityId(3, 0), {
      initialPosition: { x: 1, y: 2, z: 3 },
      initialRotation: { x: 0, y: 1, z: 0, w: 0 },
      initialLinearVelocity: { x: 4, y: 5, z: 6 },
      initialAngularVelocity: { x: 7, y: 8, z: 9 },
    });

    const customState = service.getBodyState(createEntityId(3, 0));
    expect(customState).toEqual({
      position: { x: 1, y: 2, z: 3 },
      rotation: { x: 0, y: 1, z: 0, w: 0 },
      linearVelocity: { x: 4, y: 5, z: 6 },
      angularVelocity: { x: 7, y: 8, z: 9 },
    });

    // Snapshot must be cloned and not mutate internal state.
    if (customState) {
      customState.position.x = 123;
    }
    expect(service.getBodyState(createEntityId(3, 0))?.position.x).toBe(1);
  });

  it("supports partial body state updates via setBodyState", () => {
    const { service } = setup();

    service.createBody(createEntityId(10, 0), {
      initialPosition: { x: 1, y: 2, z: 3 },
      initialLinearVelocity: { x: 4, y: 5, z: 6 },
    });

    expect(
      service.setBodyState(createEntityId(10, 0), {
        position: { y: 20 },
        linearVelocity: { z: 60 },
      }),
    ).toBe(true);

    expect(service.getBodyState(createEntityId(10, 0))).toEqual({
      position: { x: 1, y: 20, z: 3 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocity: { x: 4, y: 5, z: 60 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    });
  });

  it("setBodyState returns false for missing body", () => {
    const { service } = setup();
    expect(service.setBodyState(createEntityId(404, 0), { position: { x: 1 } })).toBe(false);
  });

  it("setBodyState can patch rotation without resetting untouched fields", () => {
    const { service } = setup();
    service.createBody(createEntityId(11, 0), {
      initialRotation: { x: 0.1, y: 0.2, z: 0.3, w: 0.4 },
    });

    expect(service.setBodyState(createEntityId(11, 0), { rotation: { w: 1 } })).toBe(true);
    expect(service.getBodyState(createEntityId(11, 0))?.rotation).toEqual({
      x: 0.1,
      y: 0.2,
      z: 0.3,
      w: 1,
    });
  });

  it("applyImpulse updates local linear velocity", () => {
    const { service } = setup();
    service.createBody(createEntityId(12, 0), {
      initialLinearVelocity: { x: 1, y: 0, z: 0 },
    });

    expect(service.applyImpulse(createEntityId(12, 0), { x: 2, y: -1 })).toBe(true);
    expect(service.getBodyState(createEntityId(12, 0))?.linearVelocity).toEqual({
      x: 3,
      y: -1,
      z: 0,
    });
  });

  it("applyImpulse is mass-aware (delta-v = impulse / mass)", () => {
    const { service } = setup();
    service.createBody(createEntityId(120, 0), {
      mass: 2,
      initialLinearVelocity: { x: 0, y: 0, z: 0 },
    });

    expect(service.applyImpulse(createEntityId(120, 0), { x: 2 })).toBe(true);
    expect(service.getLinearVelocity(createEntityId(120, 0))?.x).toBeCloseTo(1, 6);
  });

  it("applyImpulse returns false for missing body", () => {
    const { service } = setup();
    expect(service.applyImpulse(createEntityId(999, 0), { x: 1 })).toBe(false);
  });

  it("supports getLinearVelocity / setLinearVelocity", () => {
    const { service } = setup();
    service.createBody(createEntityId(14, 0), {
      initialLinearVelocity: { x: 1, y: 2, z: 3 },
    });

    expect(service.getLinearVelocity(createEntityId(14, 0))).toEqual({ x: 1, y: 2, z: 3 });
    expect(service.setLinearVelocity(createEntityId(14, 0), { y: 20 })).toBe(true);
    expect(service.getLinearVelocity(createEntityId(14, 0))).toEqual({ x: 1, y: 20, z: 3 });
  });

  it("supports getAngularVelocity / setAngularVelocity", () => {
    const { service } = setup();
    service.createBody(createEntityId(15, 0), {
      initialAngularVelocity: { x: 0.5, y: 1, z: 1.5 },
    });

    expect(service.getAngularVelocity(createEntityId(15, 0))).toEqual({ x: 0.5, y: 1, z: 1.5 });
    expect(service.setAngularVelocity(createEntityId(15, 0), { z: 9 })).toBe(true);
    expect(service.getAngularVelocity(createEntityId(15, 0))).toEqual({ x: 0.5, y: 1, z: 9 });
  });

  it("get/set linear velocity handles missing body safely", () => {
    const { service } = setup();
    expect(service.getLinearVelocity(createEntityId(404, 0))).toBeUndefined();
    expect(service.setLinearVelocity(createEntityId(404, 0), { x: 1 })).toBe(false);
  });

  it("get/set angular velocity handles missing body safely", () => {
    const { service } = setup();
    expect(service.getAngularVelocity(createEntityId(405, 0))).toBeUndefined();
    expect(service.setAngularVelocity(createEntityId(405, 0), { y: 2 })).toBe(false);
  });

  it("removes the body when engine.destroyEntity runs", async () => {
    const engine = await createEngine({ maxEntities: 16 });
    // The fake service is not a `WasmBridgeImpl`; method bivariance lets the host take it as is.
    const host: { provide(key: string, service: unknown): void } = engine;
    host.provide("wasm:bridge", mockBridge.service);
    engine.activate();
    try {
      await engine.use(Physics3DPlugin());
      const service = engine.inject("physics3d");
      const id = engine.createEntity();

      service.createBody(id, { kind: "kinematic" });
      expect(service.hasBody(id)).toBe(true);

      expect(engine.destroyEntity(id)).toBe(true);
      expect(engine.isAlive(id)).toBe(false);
      expect(service.hasBody(id)).toBe(false);
      expect(service.getBodyCount()).toBe(0);
    } finally {
      engine.deactivate();
      await engine.stop();
    }
  });

  it("cleans hook subscription and local registry on plugin destroy", async () => {
    const engine = await createEngine({ maxEntities: 16 });
    // The fake service is not a `WasmBridgeImpl`; method bivariance lets the host take it as is.
    const host: { provide(key: string, service: unknown): void } = engine;
    host.provide("wasm:bridge", mockBridge.service);
    engine.activate();
    const plugin = Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } });
    try {
      await engine.use(plugin);
      const service = engine.inject("physics3d");
      const id = engine.createEntity();
      service.createBody(id, {
        kind: "dynamic",
        initialPosition: { x: 0, y: 0, z: 0 },
        initialLinearVelocity: { x: 10, y: 0, z: 0 },
      });
      expect(service.getBodyCount()).toBe(1);

      const steps = physics3dStep.mock.calls.length;
      await engine.hooks.callHook("engine:before-update", 1 / 60);
      expect(service.getBodyState(id)?.position.x).toBeCloseTo(10 / 60, 6);
      expect(physics3dStep).toHaveBeenCalledTimes(steps + 1);

      await engine.unuse(plugin.name);
      expect(service.getBodyCount()).toBe(0);
      expect(service.isReady()).toBe(false);
      await engine.hooks.callHook("engine:before-update", 1 / 60);
      await engine.hooks.callHook("engine:update", 1 / 60);
      expect(physics3dStep).toHaveBeenCalledTimes(steps + 1);
    } finally {
      engine.deactivate();
      await engine.stop();
    }
  });

  it("exposes manual step bridge when initialized", () => {
    const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });

    service.createBody(createEntityId(50, 0), {
      initialPosition: { x: 0, y: 0, z: 0 },
      initialLinearVelocity: { x: 10, y: 0, z: 0 },
    });

    service.step(1 / 60);
    expect(physics3dStep).toHaveBeenCalledWith(1 / 60);
    expect(service.getBodyState(createEntityId(50, 0))?.position.x).toBeCloseTo(10 / 60, 6);
  });

  it("auto-steps during onBeforeUpdate with positive delta", () => {
    const { service, hookMap } = setup({ gravity: { x: 0, y: 0, z: 0 } });
    service.createBody(createEntityId(51, 0), {
      initialPosition: { x: 0, y: 1, z: 0 },
      initialLinearVelocity: { x: 0, y: -2, z: 0 },
    });

    hookMap.get("engine:before-update")?.(1 / 120);
    expect(physics3dStep).toHaveBeenCalledWith(1 / 120);
    expect(service.getBodyState(createEntityId(51, 0))?.position.y).toBeCloseTo(1 - 2 / 120, 6);
  });

  it("setLinearVelocity affects subsequent integration", () => {
    const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });
    service.createBody(createEntityId(52, 0), {
      initialPosition: { x: 0, y: 0, z: 0 },
      initialLinearVelocity: { x: 0, y: 0, z: 0 },
    });

    service.setLinearVelocity(createEntityId(52, 0), { x: 6 });
    service.step(0.5);

    expect(service.getBodyState(createEntityId(52, 0))?.position.x).toBeCloseTo(3, 6);
    expect(service.getLinearVelocity(createEntityId(52, 0))?.x).toBeCloseTo(6, 6);
  });

  it("angular velocity set/read persists across step", () => {
    const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });
    service.createBody(createEntityId(53, 0));
    service.setAngularVelocity(createEntityId(53, 0), { x: 2, y: 3, z: 4 });

    service.step(0.25);
    expect(service.getAngularVelocity(createEntityId(53, 0))).toEqual({ x: 2, y: 3, z: 4 });
  });

  it("applies gravity to dynamic bodies during step", () => {
    const { service } = setup({ gravity: { x: 0, y: -10, z: 0 } });
    service.createBody(createEntityId(60, 0), {
      kind: "dynamic",
      initialPosition: { x: 0, y: 0, z: 0 },
      initialLinearVelocity: { x: 0, y: 0, z: 0 },
    });

    service.step(0.5);
    const state = service.getBodyState(createEntityId(60, 0));
    expect(state?.linearVelocity.y).toBeCloseTo(-5, 6);
    expect(state?.position.y).toBeCloseTo(-2.5, 6);
  });

  it("applies linear damping during integration", () => {
    const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });
    service.createBody(createEntityId(63, 0), {
      kind: "dynamic",
      linearDamping: 1,
      initialPosition: { x: 0, y: 0, z: 0 },
      initialLinearVelocity: { x: 10, y: 0, z: 0 },
    });

    service.step(0.5);
    expect(service.getLinearVelocity(createEntityId(63, 0))?.x).toBeCloseTo(5, 6);
    expect(service.getBodyState(createEntityId(63, 0))?.position.x).toBeCloseTo(2.5, 6);
  });

  it("applies angular damping during integration", () => {
    const { service } = setup({ gravity: { x: 0, y: 0, z: 0 } });
    service.createBody(createEntityId(64, 0), {
      kind: "kinematic",
      angularDamping: 2,
      initialAngularVelocity: { x: 0, y: 4, z: 0 },
    });

    service.step(0.25);
    expect(service.getAngularVelocity(createEntityId(64, 0))?.y).toBeCloseTo(2, 6);
  });

  it("does not move fixed bodies during step", () => {
    const { service } = setup({ gravity: { x: 0, y: -10, z: 0 } });
    service.createBody(createEntityId(61, 0), {
      kind: "fixed",
      initialPosition: { x: 3, y: 4, z: 5 },
      initialLinearVelocity: { x: 10, y: 10, z: 10 },
    });

    service.step(1);
    expect(service.getBodyState(createEntityId(61, 0))).toEqual({
      position: { x: 3, y: 4, z: 5 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      linearVelocity: { x: 10, y: 10, z: 10 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    });
  });

  it("changing kind from fixed to dynamic re-enables gravity/integration", () => {
    const { service } = setup({ gravity: { x: 0, y: -10, z: 0 } });
    service.createBody(createEntityId(62, 0), {
      kind: "fixed",
      initialPosition: { x: 0, y: 0, z: 0 },
      initialLinearVelocity: { x: 0, y: 0, z: 0 },
    });

    service.step(0.5);
    expect(service.getBodyState(createEntityId(62, 0))?.position.y).toBeCloseTo(0, 6);

    service.setBodyKind(createEntityId(62, 0), "dynamic");
    service.step(0.5);
    const state = service.getBodyState(createEntityId(62, 0));
    expect(state?.linearVelocity.y).toBeCloseTo(-5, 6);
    expect(state?.position.y).toBeCloseTo(-2.5, 6);
  });

  it("does not auto-step for zero or negative delta", () => {
    const { hookMap } = setup();

    hookMap.get("engine:before-update")?.(0);
    hookMap.get("engine:before-update")?.(-0.01);
    expect(physics3dStep).not.toHaveBeenCalled();
  });

  it("does not auto-step after destroy", () => {
    const { plugin, hookMap } = setup();
    plugin.teardown!();

    hookMap.get("engine:before-update")?.(1 / 60);
    expect(physics3dStep).not.toHaveBeenCalled();
  });

  it("throws PhysicsStaleEntityError from every guarded method", () => {
    const dead = createEntityId(9, 0);
    const { service } = setup(undefined, { isAlive: () => false });
    const calls: Array<[string, () => unknown]> = [
      ["createBody", () => service.createBody(dead)],
      ["getBodyKind", () => service.getBodyKind(dead)],
      ["setBodyKind", () => service.setBodyKind(dead, "dynamic")],
      ["getBodyState", () => service.getBodyState(dead)],
      ["setBodyState", () => service.setBodyState(dead, { position: { x: 1 } })],
      ["applyImpulse", () => service.applyImpulse(dead, { x: 1 })],
      ["applyAngularImpulse", () => service.applyAngularImpulse(dead, { x: 1 })],
      ["applyTorque", () => service.applyTorque(dead, { x: 1 })],
      ["getLinearVelocity", () => service.getLinearVelocity(dead)],
      ["setLinearVelocity", () => service.setLinearVelocity(dead, { x: 1 })],
      ["getAngularVelocity", () => service.getAngularVelocity(dead)],
      ["setAngularVelocity", () => service.setAngularVelocity(dead, { x: 1 })],
      ["setKinematicPosition", () => service.setKinematicPosition(dead, { x: 0, y: 0, z: 0 })],
      [
        "addCollider",
        () => service.addCollider(dead, { shape: { type: "box", halfX: 1, halfY: 1, halfZ: 1 } }),
      ],
      [
        "addCompoundCollider",
        () =>
          service.addCompoundCollider(dead, {
            shapes: [{ type: "box", halfX: 1, halfY: 1, halfZ: 1 }],
          }),
      ],
      [
        "rebuildMeshCollider",
        () =>
          service.rebuildMeshCollider(
            dead,
            0,
            new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
            new Uint32Array([0, 1, 2]),
          ),
      ],
      ["getSensorState", () => service.getSensorState(dead, 0)],
      ["updateSensorState", () => service.updateSensorState(dead, 0, true, 1)],
      ["getBodySnapshot", () => service.getBodySnapshot(dead)],
      ["addForce", () => service.addForce(dead, { x: 1 })],
      ["addTorque", () => service.addTorque(dead, { x: 1 })],
      ["addForceAtPoint", () => service.addForceAtPoint(dead, { x: 1 }, { y: 1 })],
      ["setGravityScale", () => service.setGravityScale(dead, 0)],
      ["getGravityScale", () => service.getGravityScale(dead)],
      ["lockTranslations", () => service.lockTranslations(dead, true, false, false)],
      ["lockRotations", () => service.lockRotations(dead, true, false, false)],
      ["setBodySleeping", () => service.setBodySleeping(dead, true)],
      ["isBodySleeping", () => service.isBodySleeping(dead)],
      ["addCharacterController", () => service.addCharacterController(dead)],
      ["addFixedJoint", () => service.addFixedJoint({ bodyA: dead, bodyB: dead })],
      ["addRevoluteJoint", () => service.addRevoluteJoint({ bodyA: dead, bodyB: dead })],
      ["addPrismaticJoint", () => service.addPrismaticJoint({ bodyA: dead, bodyB: dead })],
      ["addBallJoint", () => service.addBallJoint({ bodyA: dead, bodyB: dead })],
      [
        "addSpringJoint",
        () =>
          service.addSpringJoint({
            bodyA: dead,
            bodyB: dead,
            restLength: 1,
            stiffness: 1,
            damping: 1,
          }),
      ],
    ];

    for (const [operation, run] of calls) {
      try {
        run();
        expect.fail(`${operation} should throw`);
      } catch (error) {
        expect(error).toBeInstanceOf(PhysicsStaleEntityError);
        expect(Object.getPrototypeOf(error)).toBe(PhysicsStaleEntityError.prototype);
        if (!(error instanceof PhysicsStaleEntityError)) throw error;
        const stale = error;
        expect(stale.code).toBe("PHYSICS3D:STALE_ENTITY");
        expect(stale.operation).toBe(operation);
        expect(stale.entityId).toBe(dead);
      }
    }
  });

  it("returns false or no-ops for idempotent methods on a stale id", () => {
    const owner = createEntityId(1, 0);
    const stale = createEntityId(1, 1);
    const { service } = setup(undefined, { isAlive: (id) => id === owner });
    service.createBody(owner, { kind: "dynamic" });

    expect(service.removeBody(stale)).toBe(false);
    expect(service.hasBody(stale)).toBe(false);
    expect(service.removeCollider(stale, 0)).toBe(false);
    expect(() => service.removeCharacterController(stale)).not.toThrow();
    expect(service.hasBody(owner)).toBe(true);
    expect(service.getBodyCount()).toBe(1);
  });
});
