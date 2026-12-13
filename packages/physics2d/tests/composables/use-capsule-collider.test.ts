/**
 * @file useCapsuleCollider() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider.js";

describe("useCapsuleCollider", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  it("creates a rigid body (capsule approximation)", async () => {
    await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(rig.log.addRigidBody).toHaveLength(1);
  });

  it("returns colliderId equal to the bodyHandle", async () => {
    const { result } = await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(result.colliderId).toBe(99);
  });

  it("isSensor defaults to false", async () => {
    const { result } = await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(result.isSensor).toBe(false);
  });

  it("uses addBoxCollider (capsule approximation via box)", async () => {
    await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(rig.log.addBoxCollider).toHaveLength(1);
    expect(rig.log.addBallCollider).toHaveLength(0);
  });

  it("uses radius as half-width and height/2 as half-height", async () => {
    const { entityId } = await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(rig.log.addBoxCollider).toContainEqual([entityId, 10, 20, expect.anything()]);
  });

  it("passes isSensor to addBoxCollider", async () => {
    await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40, isSensor: true }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ isSensor: true }),
    ]);
  });

  it("passes offsetX/offsetY to addBoxCollider, not to addRigidBody", async () => {
    const { entityId } = await rig.mount(() =>
      useCapsuleCollider({ radius: 10, height: 40, offsetX: 1, offsetY: 2 }),
    );
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBoxCollider).toContainEqual([
      entityId,
      10,
      20,
      expect.objectContaining({ offsetX: 1, offsetY: 2 }),
    ]);
  });

  it("passes no offset to addBoxCollider when none is given", async () => {
    const { entityId } = await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40 }));
    expect(rig.log.addRigidBody).toContainEqual([entityId, "fixed"]);
    expect(rig.log.addBoxCollider).toContainEqual([entityId, 10, 20, {}]);
  });

  it("passes layer/mask to addBoxCollider", async () => {
    await rig.mount(() => useCapsuleCollider({ radius: 10, height: 40, layer: 2, mask: 4 }));
    expect(rig.log.addBoxCollider).toContainEqual([
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ layer: 2, mask: 4 }),
    ]);
  });
});
