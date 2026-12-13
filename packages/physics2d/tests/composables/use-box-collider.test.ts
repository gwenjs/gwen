/**
 * @file useBoxCollider() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useBoxCollider } from "../../src/composables/use-box-collider.js";

describe("useBoxCollider", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  it("calls addBoxCollider with half-extents (w/2, h/2)", async () => {
    const { entityId } = await rig.mount(() => useBoxCollider({ w: 40, h: 20 }));
    expect(rig.log.addBoxCollider).toContainEqual([entityId, 20, 10, expect.anything()]);
  });

  it("returns colliderId equal to the bodyHandle", async () => {
    const { result } = await rig.mount(() => useBoxCollider({ w: 10, h: 10 }));
    expect(result.colliderId).toBe(99);
  });

  it("accepts d parameter (ignored in 2D) without throwing", async () => {
    // A variable, not a literal: a literal would fail the excess-property check on `d`.
    const options = { w: 10, h: 10, d: 5 };
    await expect(rig.mount(() => useBoxCollider(options))).resolves.toHaveProperty("result");
  });

  it("passes isSensor correctly to addBoxCollider", async () => {
    await rig.mount(() => useBoxCollider({ w: 10, h: 10, isSensor: true }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ isSensor: true }),
    ]);
  });

  it("isSensor defaults to false in the returned handle", async () => {
    const { result } = await rig.mount(() => useBoxCollider({ w: 10, h: 10 }));
    expect(result.isSensor).toBe(false);
  });

  it("passes offsetX/offsetY to addBoxCollider, not to addRigidBody", async () => {
    const { entityId } = await rig.mount(() =>
      useBoxCollider({ w: 10, h: 10, offsetX: 5, offsetY: 3 }),
    );
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBoxCollider).toContainEqual([
      entityId,
      5,
      5,
      expect.objectContaining({ offsetX: 5, offsetY: 3 }),
    ]);
  });

  it("passes no offset to addBoxCollider when none is given", async () => {
    const { entityId } = await rig.mount(() => useBoxCollider({ w: 10, h: 10 }));
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBoxCollider).toContainEqual([entityId, 5, 5, {}]);
  });

  it("passes layer as layer and mask as mask", async () => {
    await rig.mount(() => useBoxCollider({ w: 10, h: 10, layer: 4, mask: 3 }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ layer: 4, mask: 3 }),
    ]);
  });

  it("creates a fixed body (not dynamic)", async () => {
    await rig.mount(() => useBoxCollider({ w: 10, h: 10 }));
    expect(rig.log.addRigidBody).toContainEqual([expect.anything(), "fixed"]);
  });
});
