/**
 * @file useStaticBody() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useShape } from "../../src/composables/use-shape.js";
import { useStaticBody } from "../../src/composables/use-static-body.js";

describe("useStaticBody", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  it('calls addRigidBody with type "fixed"', async () => {
    await rig.mount(() => useStaticBody());
    expect(rig.log.addRigidBody).toContainEqual([expect.anything(), "fixed"]);
  });

  it("passes no pose to addRigidBody", async () => {
    const { entityId } = await rig.mount(() => useStaticBody());
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
  });

  it("adds a box collider by default", async () => {
    await rig.mount(() => useStaticBody());
    expect(rig.log.addBoxCollider).toHaveLength(1);
  });

  it("returns the bodyHandle as bodyId", async () => {
    const { result } = await rig.mount(() => useStaticBody());
    expect(result.bodyId).toBe(99);
  });

  it("is active by default", async () => {
    expect((await rig.mount(() => useStaticBody())).result.active).toBe(true);
  });

  it("disable() calls removeBody and sets active to false", async () => {
    const { result: h } = await rig.mount(() => useStaticBody());
    h.disable();
    expect(rig.log.removeBody).toHaveLength(1);
    expect(h.active).toBe(false);
  });

  it("enable() restores active state after disable", async () => {
    const { result: h } = await rig.mount(() => useStaticBody());
    h.disable();
    h.enable();
    expect(h.active).toBe(true);
  });

  it("passes layer as layer and mask as mask", async () => {
    await rig.mount(() => useStaticBody({ layer: 4, mask: 3 }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ layer: 4, mask: 3 }),
    ]);
  });

  it("passes isSensor flag to the collider", async () => {
    await rig.mount(() => useStaticBody({ isSensor: true }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ isSensor: true }),
    ]);
  });

  it('uses addBallCollider when shape is "ball"', async () => {
    await rig.mount(() => useStaticBody({ shape: "ball" }));
    expect(rig.log.addBallCollider).toHaveLength(1);
    expect(rig.log.addBoxCollider).toHaveLength(0);
  });

  it('uses addBoxCollider when shape is "box"', async () => {
    await rig.mount(() => useStaticBody({ shape: "box" }));
    expect(rig.log.addBoxCollider).toHaveLength(1);
    expect(rig.log.addBallCollider).toHaveLength(0);
  });

  it("enable() after disable() re-creates the body", async () => {
    const { result: h } = await rig.mount(() => useStaticBody());
    h.disable();
    rig.log.addRigidBody.length = 0;
    rig.log.addBoxCollider.length = 0;
    h.enable();
    // Should have re-called addRigidBody to recreate the body
    expect(rig.log.addRigidBody).toHaveLength(1);
    expect(h.active).toBe(true);
  });

  it("disable() is idempotent", async () => {
    const { result: h } = await rig.mount(() => useStaticBody());
    h.disable();
    h.disable();
    // removeBody called only once
    expect(rig.log.removeBody).toHaveLength(1);
  });

  it("uses addBoxCollider when no shape specified", async () => {
    await rig.mount(() => useStaticBody({}));
    expect(rig.log.addBoxCollider).toHaveLength(1);
    expect(rig.log.addBallCollider).toHaveLength(0);
  });

  it("passes default half-extents of half a metre (pixelsPerMeter / 2) to box collider", async () => {
    const { entityId } = await rig.mount(() => useStaticBody());
    expect(rig.log.addBoxCollider).toContainEqual([entityId, 25, 25, expect.anything()]);
  });

  it("passes default radius of half a metre (pixelsPerMeter / 2) to ball collider", async () => {
    const { entityId } = await rig.mount(() => useStaticBody({ shape: "ball" }));
    expect(rig.log.addBallCollider).toContainEqual([entityId, 25, expect.anything()]);
  });

  it("reads Shape component for box dimensions when present", async () => {
    const { entityId } = await rig.mount(() => {
      useShape({ w: 100, h: 40 });
      return useStaticBody();
    });

    expect(rig.log.addBoxCollider).toContainEqual([
      entityId,
      50, // w/2
      20, // h/2
      expect.anything(),
    ]);
  });

  it("reads Shape component radius for ball shape when present", async () => {
    const { entityId } = await rig.mount(() => {
      useShape({ radius: 25 });
      return useStaticBody({ shape: "ball" });
    });

    expect(rig.log.addBallCollider).toContainEqual([
      entityId,
      25, // radius from Shape
      expect.anything(),
    ]);
  });

  it("falls back to pixelsPerMeter / 2 defaults when Shape component absent", async () => {
    const { entityId } = await rig.mount(() => useStaticBody());

    expect(rig.log.addBoxCollider).toContainEqual([
      entityId,
      25, // default hw: half a metre at 50 world units per metre
      25, // default hh
      expect.anything(),
    ]);
  });

  it("teleport calls teleportBody with the entity and the position", async () => {
    const { result: h, entityId } = await rig.mount(() => useStaticBody());
    expect(typeof h.teleport).toBe("function");
    h.teleport(10, 20);
    expect(rig.log.teleportBody).toEqual([[entityId, 10, 20]]);
  });
});
