/**
 * @file useKinematicBody() composable tests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { defineSystem } from "@gwenjs/core/system";

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("@gwenjs/core", () => ({}));

vi.mock("@gwenjs/core/internal", () => ({
  _getActorEntityId: vi.fn(() => 10n),
}));

/** `teleportBody` stand-in: records each call. */
const teleportCalls: Array<[bigint, number, number]> = [];

const mockPhysics = {
  addRigidBody: vi.fn(() => 77),
  removeBody: vi.fn(),
  getPosition: vi.fn(() => ({ x: 0, y: 0, rotation: 0 })),
  setKinematicPositionWithAngle: vi.fn(() => true),
  setKinematicPosition: vi.fn(),
  teleportBody: (entityId: bigint, x: number, y: number): void => {
    teleportCalls.push([entityId, x, y]);
  },
};

vi.mock("../../src/composables.js", () => ({
  usePhysics2D: vi.fn(() => mockPhysics),
}));

import { useKinematicBody } from "../../src/composables/use-kinematic-body.js";

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("useKinematicBody (physics2d)", () => {
  let engine: Awaited<ReturnType<typeof createEngine>>;

  beforeEach(async () => {
    // maxDeltaSeconds 10: advance() caps dt at 0.1 by default, which would hide the dt 0.5 and 1.0 cases.
    engine = await createEngine({ maxDeltaSeconds: 10 });
  });

  afterEach(async () => {
    await engine.stop();
  });

  // The real onBeforeUpdate needs a scope: a system is the lightest one, and advance() runs the real frame.
  let mounted = 0;
  async function mount<T>(setup: () => T): Promise<T> {
    let result!: T;
    await engine.use(
      defineSystem(`use-kinematic-body-test-${++mounted}`, () => {
        result = setup();
      })(),
    );
    return result;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    teleportCalls.length = 0;
    mockPhysics.addRigidBody.mockReturnValue(77);
    mockPhysics.getPosition.mockReturnValue({ x: 0, y: 0, rotation: 0 });
    mockPhysics.setKinematicPositionWithAngle.mockReturnValue(true);
  });

  it('calls addRigidBody with type "kinematic"', async () => {
    await mount(() => useKinematicBody());
    expect(mockPhysics.addRigidBody).toHaveBeenCalledWith(10n, "kinematic");
  });

  it("does not aim the body when initialPosition is absent", async () => {
    await mount(() => useKinematicBody());
    // An aim at the origin would send the body there at its first step.
    expect(mockPhysics.addRigidBody).toHaveBeenCalledWith(10n, "kinematic");
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("aims the body at initialPosition and initialRotation when both are given", async () => {
    // Without initialPosition the same rotation is not aimed at creation.
    await mount(() => useKinematicBody({ initialRotation: 1.5 }));
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
    await mount(() => useKinematicBody({ initialPosition: { x: 3, y: 4 }, initialRotation: 1.5 }));
    expect(mockPhysics.addRigidBody).toHaveBeenLastCalledWith(10n, "kinematic", 3, 4);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledTimes(1);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(10n, 3, 4, 1.5);
  });

  it("enable() re-adds the body without a pose when initialPosition is absent", async () => {
    const h = await mount(() => useKinematicBody());
    h.disable();
    mockPhysics.addRigidBody.mockClear();
    h.enable();
    expect(mockPhysics.addRigidBody).toHaveBeenCalledWith(10n, "kinematic");
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("bodyId equals the handle returned by addRigidBody", async () => {
    const h = await mount(() => useKinematicBody());
    expect(h.bodyId).toBe(77);
  });

  it("active is true initially", async () => {
    expect((await mount(() => useKinematicBody())).active).toBe(true);
  });

  it("velocity getter returns {x:0, y:0} initially", async () => {
    expect((await mount(() => useKinematicBody())).velocity).toEqual({ x: 0, y: 0 });
  });

  it("angularVelocity getter returns 0 initially", async () => {
    expect((await mount(() => useKinematicBody())).angularVelocity).toBe(0);
  });

  it("setVelocity stores values returned by velocity getter", async () => {
    const h = await mount(() => useKinematicBody());
    h.setVelocity(3, 4);
    expect(h.velocity).toEqual({ x: 3, y: 4 });
  });

  it("setAngularVelocity stores value returned by angularVelocity getter", async () => {
    const h = await mount(() => useKinematicBody());
    h.setAngularVelocity(1.5);
    expect(h.angularVelocity).toBe(1.5);
  });

  it("setAngularVelocity is a no-op when fixedRotation: true", async () => {
    const h = await mount(() => useKinematicBody({ fixedRotation: true }));
    h.setAngularVelocity(99);
    expect(h.angularVelocity).toBe(0);
  });

  it("onBeforeUpdate integrates position via setKinematicPositionWithAngle", async () => {
    const h = await mount(() => useKinematicBody());
    h.setVelocity(2, 3);
    mockPhysics.getPosition.mockReturnValue({ x: 1, y: 1, rotation: 0 });
    await engine.advance(0.5); // dt = 0.5s
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(
      10n,
      2,
      2.5,
      0, // x=1+2*0.5=2, y=1+3*0.5=2.5, angle=0
    );
  });

  it("onBeforeUpdate integrates angle when setAngularVelocity was called", async () => {
    const h = await mount(() => useKinematicBody());
    h.setAngularVelocity(2);
    mockPhysics.getPosition.mockReturnValue({ x: 0, y: 0, rotation: 1 });
    await engine.advance(0.5);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(
      10n,
      0,
      0,
      2, // angle = 1 + 2*0.5 = 2
    );
  });

  it("onBeforeUpdate is a no-op when body is inactive", async () => {
    const h = await mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    h.disable();
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    await engine.advance(0.1);
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("onBeforeUpdate is a no-op when dt <= 0", async () => {
    const h = await mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    await engine.advance(0);
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("moveTo calls setKinematicPositionWithAngle immediately", async () => {
    const h = await mount(() => useKinematicBody());
    h.moveTo(5, 6, 1.2);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(10n, 5, 6, 1.2);
  });

  it("moveTo defaults angle to 0 when omitted", async () => {
    const h = await mount(() => useKinematicBody());
    h.moveTo(1, 2);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(10n, 1, 2, 0);
  });

  it("moveTo is a no-op when inactive", async () => {
    const h = await mount(() => useKinematicBody());
    h.disable();
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    h.moveTo(9, 9);
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const h = await mount(() => useKinematicBody());
    h.disable();
    expect(mockPhysics.removeBody).toHaveBeenCalled();
    expect(h.active).toBe(false);
  });

  it("enable() after disable recreates the body", async () => {
    const h = await mount(() => useKinematicBody({ initialPosition: { x: 3, y: 4 } }));
    h.disable();
    vi.clearAllMocks();
    mockPhysics.addRigidBody.mockReturnValue(77);
    h.enable();
    expect(mockPhysics.addRigidBody).toHaveBeenCalledWith(10n, "kinematic", 3, 4);
    expect(h.active).toBe(true);
  });

  it("disable() twice is a no-op on the second call", async () => {
    const h = await mount(() => useKinematicBody());
    h.disable();
    vi.clearAllMocks();
    h.disable();
    expect(mockPhysics.removeBody).not.toHaveBeenCalled();
  });

  it("enable() twice is a no-op on the second call", async () => {
    const h = await mount(() => useKinematicBody());
    vi.clearAllMocks();
    h.enable();
    expect(mockPhysics.addRigidBody).not.toHaveBeenCalled();
  });

  it("passes initialPosition to addRigidBody", async () => {
    await mount(() => useKinematicBody({ initialPosition: { x: 3, y: 4 } }));
    expect(mockPhysics.addRigidBody).toHaveBeenCalledWith(10n, "kinematic", 3, 4);
  });

  it("initialRotation sets the starting angle", async () => {
    const h = await mount(() => useKinematicBody({ initialRotation: Math.PI }));
    // No initialPosition: nothing is aimed at creation, the body is aimed once in the first frame.
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
    mockPhysics.getPosition.mockReturnValue({ x: 5, y: 6, rotation: 0 });
    await engine.advance(0.1);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenNthCalledWith(
      1,
      10n,
      5,
      6,
      Math.PI,
    );
    // Once: the next frame only integrates.
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    await engine.advance(0.1);
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalledWith(10n, 5, 6, Math.PI);
    // enable() arms it again.
    h.disable();
    h.enable();
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    await engine.advance(0.1);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenNthCalledWith(
      1,
      10n,
      5,
      6,
      Math.PI,
    );
  });

  it("aims initialRotation in a frame with dt 0, before the dt guard", async () => {
    await mount(() => useKinematicBody({ initialRotation: Math.PI / 2 }));
    mockPhysics.getPosition.mockReturnValue({ x: 3, y: 4, rotation: 0 });
    // dt 0 is the frame of a paused game (timeScale 0): the dt guard returns, the aim still runs.
    await engine.advance(0);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(10n, 3, 4, Math.PI / 2);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledTimes(1);
  });

  it("moveTo ignores angle when fixedRotation: true", async () => {
    const h = await mount(() => useKinematicBody({ fixedRotation: true }));
    vi.clearAllMocks();
    h.moveTo(5, 6, 1.2);
    expect(mockPhysics.setKinematicPositionWithAngle).toHaveBeenCalledWith(10n, 5, 6, 0);
  });

  it("onBeforeUpdate is a no-op when dt is NaN", async () => {
    const h = await mount(() => useKinematicBody());
    h.setVelocity(1, 1);
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    await engine.advance(NaN);
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });

  it("teleport calls teleportBody with the entity and the position and keeps the angle", async () => {
    const h = await mount(() =>
      useKinematicBody({ initialPosition: { x: 1, y: 2 }, initialRotation: 1.5 }),
    );
    expect(typeof h.teleport).toBe("function");
    mockPhysics.setKinematicPositionWithAngle.mockClear();
    h.teleport(7, 8);
    expect(teleportCalls).toEqual([[10n, 7, 8]]);
    // An aim through setKinematicPositionWithAngle would set the angle and wait for the next step.
    expect(mockPhysics.setKinematicPositionWithAngle).not.toHaveBeenCalled();
  });
});
