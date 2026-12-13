/**
 * @file useDynamicBody() composable tests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useDynamicBody } from "../../src/composables/use-dynamic-body.js";

describe("useDynamicBody", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    // maxDeltaSeconds 10: advance() caps dt at 0.1 by default, which would hide the dt 0.5 and 1.0 cases.
    rig = await physicsRig({ maxDeltaSeconds: 10 });
    rig.answers.velocity = { x: 1.5, y: 2.5 };
  });

  afterEach(async () => {
    await rig.stop();
  });

  it('calls addRigidBody with type "dynamic"', async () => {
    await rig.mount(() => useDynamicBody());
    expect(rig.log.addRigidBody).toContainEqual([
      expect.anything(),
      "dynamic",
      undefined,
      undefined,
      expect.anything(),
    ]);
  });

  it("passes no pose to addRigidBody", async () => {
    const { entityId } = await rig.mount(() => useDynamicBody());
    expect(rig.log.addRigidBody).toContainEqual([entityId, "dynamic", undefined, undefined, {}]);
  });

  it("passes no pose again after disable and enable", async () => {
    const { result: h, entityId } = await rig.mount(() => useDynamicBody());
    h.disable();
    h.enable();
    expect(rig.log.addRigidBody).toHaveLength(2);
    expect(rig.log.addRigidBody.at(-1)).toEqual([entityId, "dynamic", undefined, undefined, {}]);
  });

  it("returns the bodyHandle as bodyId", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    expect(h.bodyId).toBe(99);
  });

  it("is active by default", async () => {
    expect((await rig.mount(() => useDynamicBody())).result.active).toBe(true);
  });

  it("applyImpulse delegates to physics.applyImpulse", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.applyImpulse(10, 20);
    expect(rig.log.applyImpulse).toContainEqual([expect.anything(), 10, 20]);
  });

  it("setVelocity delegates to physics.setLinearVelocity", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.setVelocity(3, 4);
    expect(rig.log.setLinearVelocity).toContainEqual([expect.anything(), 3, 4]);
  });

  it("velocity getter returns current velocity from physics", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    expect(h.velocity).toEqual({ x: 1.5, y: 2.5 });
  });

  it("velocity getter returns { x:0, y:0 } when getLinearVelocity returns null", async () => {
    rig.answers.velocity = null;
    const { result: h } = await rig.mount(() => useDynamicBody());
    expect(h.velocity).toEqual({ x: 0, y: 0 });
  });

  it("passes fixedRotation on create and again after disable and enable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { result: body } = await rig.mount(() => useDynamicBody({ fixedRotation: true }));
      expect(rig.log.addRigidBody).toContainEqual([
        expect.anything(),
        "dynamic",
        undefined,
        undefined,
        expect.objectContaining({ fixedRotation: true }),
      ]);
      body.disable();
      body.enable();
      expect(rig.log.addRigidBody.at(-1)).toEqual([
        expect.anything(),
        "dynamic",
        undefined,
        undefined,
        expect.objectContaining({ fixedRotation: true }),
      ]);
      expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain(
        "not yet supported",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("passes mass and linearDamping options to addRigidBody", async () => {
    await rig.mount(() => useDynamicBody({ mass: 5, linearDamping: 0.1 }));
    expect(rig.log.addRigidBody).toContainEqual([
      expect.anything(),
      "dynamic",
      undefined,
      undefined,
      expect.objectContaining({ mass: 5, linearDamping: 0.1 }),
    ]);
  });

  it("passes angularDamping and gravityScale options to addRigidBody", async () => {
    await rig.mount(() => useDynamicBody({ angularDamping: 0.2, gravityScale: 2.5 }));
    expect(rig.log.addRigidBody).toContainEqual([
      expect.anything(),
      "dynamic",
      undefined,
      undefined,
      expect.objectContaining({ angularDamping: 0.2, gravityScale: 2.5 }),
    ]);
  });

  it('uses addBallCollider when shape is "ball"', async () => {
    await rig.mount(() => useDynamicBody({ shape: "ball" }));
    expect(rig.log.addBallCollider).toHaveLength(1);
    expect(rig.log.addBoxCollider).toHaveLength(0);
  });

  it("uses addBoxCollider by default", async () => {
    await rig.mount(() => useDynamicBody());
    expect(rig.log.addBoxCollider).toHaveLength(1);
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.disable();
    expect(rig.log.removeBody).toHaveLength(1);
    expect(h.active).toBe(false);
  });

  it("enable() restores active after disable", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.disable();
    h.enable();
    expect(h.active).toBe(true);
  });

  it("applyForce accumulates and flushes as impulse * dt on the next frame", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.applyForce(100, 200);
    // Before the frame ticks, no impulse yet
    expect(rig.log.applyImpulse).toHaveLength(0);
    // Simulate a frame tick
    await rig.engine.advance(0.016);
    expect(rig.log.applyImpulse).toContainEqual([expect.anything(), 100 * 0.016, 200 * 0.016]);
  });

  it("applyForce accumulates multiple calls within a frame", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.applyForce(100, 0);
    h.applyForce(0, 200);
    await rig.engine.advance(0.016);
    expect(rig.log.applyImpulse).toContainEqual([expect.anything(), 100 * 0.016, 200 * 0.016]);
  });

  it("applyForce accumulator resets after each frame flush", async () => {
    const { result: h } = await rig.mount(() => useDynamicBody());
    h.applyForce(100, 200);
    await rig.engine.advance(0.016);
    rig.log.applyImpulse.length = 0;
    // No force applied this frame — no impulse should fire
    await rig.engine.advance(0.016);
    expect(rig.log.applyImpulse).toHaveLength(0);
  });

  it("passes layer/mask as layer/mask", async () => {
    await rig.mount(() => useDynamicBody({ layer: 2, mask: 1 }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ layer: 2, mask: 1 }),
    ]);
  });

  it("teleport calls teleportBody with the entity and the position", async () => {
    const { result: h, entityId } = await rig.mount(() => useDynamicBody());
    expect(typeof h.teleport).toBe("function");
    h.teleport(10, 20);
    expect(rig.log.teleportBody).toEqual([[entityId, 10, 20]]);
  });
});
