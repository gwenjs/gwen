import { vi, describe, it, expect, beforeEach } from "vitest";
import { createEntityId } from "@gwenjs/schema";
import type { Physics3DBodyHandle } from "../../src/types.js";

vi.mock("@gwenjs/core/internal", () => ({
  _getActorEntityId: vi.fn(() => 1n),
}));

vi.mock("../../src/composables/collider-id.js", () => ({
  nextColliderId: vi.fn(() => 1),
}));

const mockBodyHandle: Physics3DBodyHandle = {
  bodyId: 1,
  entityId: createEntityId(0, 0),
  kind: "fixed",
  mass: 1,
  linearDamping: 0,
  angularDamping: 0,
};

const mockPhysics3D = {
  createBody: vi.fn(() => mockBodyHandle),
  removeBody: vi.fn(() => true),
  applyImpulse: vi.fn(() => true),
  applyAngularImpulse: vi.fn(() => true),
  applyTorque: vi.fn(() => true),
  setLinearVelocity: vi.fn(() => true),
  getLinearVelocity: vi.fn(() => ({ x: 1, y: 2, z: 3 })),
  getAngularVelocity: vi.fn(() => ({ x: 0.1, y: 0.2, z: 0.3 })),
  addCollider: vi.fn(() => true),
  removeCollider: vi.fn(() => true),
};

vi.mock("../../src/composables.js", () => ({
  usePhysics3D: vi.fn(() => mockPhysics3D),
}));

import { useBoxCollider } from "../../src/composables/use-box-collider.js";

describe("useBoxCollider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPhysics3D.addCollider.mockReturnValue(true);
    mockPhysics3D.removeCollider.mockReturnValue(true);
  });

  it("calls addCollider with correct box shape for w:2, h:4, d:3", () => {
    useBoxCollider({ w: 2, h: 4, d: 3 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({
        shape: { type: "box", halfX: 1, halfY: 2, halfZ: 1.5 },
      }),
    );
  });

  it("d defaults to w when omitted: w:2, h:4 → halfZ = 1 (w/2)", () => {
    useBoxCollider({ w: 2, h: 4 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({
        shape: { type: "box", halfX: 1, halfY: 2, halfZ: 1 },
      }),
    );
  });

  it("handle.colliderId is a number", () => {
    const handle = useBoxCollider({ w: 1, h: 1 });
    expect(typeof handle.colliderId).toBe("number");
  });

  it("handle.remove() calls removeCollider with the same colliderId", () => {
    const handle = useBoxCollider({ w: 1, h: 1 });
    const cid = handle.colliderId;
    handle.remove();
    expect(mockPhysics3D.removeCollider).toHaveBeenCalledWith(1n, cid);
  });

  it("passes isSensor and material to addCollider", () => {
    useBoxCollider({ w: 2, h: 2, isSensor: true, material: "ice" });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ isSensor: true, material: "ice" }),
    );
  });

  it("passes offset values to addCollider", () => {
    useBoxCollider({ w: 1, h: 1, offsetX: 0.5, offsetY: 1.0, offsetZ: -0.5 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ offsetX: 0.5, offsetY: 1.0, offsetZ: -0.5 }),
    );
  });

  it("passes layer and mask to addCollider", () => {
    useBoxCollider({ w: 1, h: 1, layer: 2, mask: 1 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 2, mask: 1 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useBoxCollider({ w: 1, h: 1 });
    const calls: readonly unknown[] = mockPhysics3D.addCollider.mock.calls;
    const first = calls[0];
    if (!Array.isArray(first)) throw new Error("addCollider was not called");
    const passed: unknown = first[1];
    expect(passed).not.toHaveProperty("layer");
    expect(passed).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", () => {
    useBoxCollider({ w: 1, h: 1, layer: "player", mask: ["a", 4] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: "player", mask: ["a", 4] }),
    );
    mockPhysics3D.addCollider.mockClear();
    useBoxCollider({ w: 1, h: 1, layer: 0, mask: [] });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ layer: 0, mask: [] }),
    );
  });

  it("passes restitution and friction to addCollider, an explicit 0 included, and leaves them out when omitted", () => {
    useBoxCollider({ w: 1, h: 1, restitution: 0, friction: 0 });
    expect(mockPhysics3D.addCollider).toHaveBeenCalledWith(
      1n,
      expect.objectContaining({ restitution: 0, friction: 0 }),
    );
    useBoxCollider({ w: 1, h: 1, material: "rubber", restitution: 0.7, friction: 2 });
    expect(mockPhysics3D.addCollider).toHaveBeenLastCalledWith(
      1n,
      expect.objectContaining({ material: "rubber", restitution: 0.7, friction: 2 }),
    );
    mockPhysics3D.addCollider.mockClear();
    useBoxCollider({ w: 1, h: 1 });
    const calls: readonly unknown[] = mockPhysics3D.addCollider.mock.calls;
    const first = calls[0];
    if (!Array.isArray(first)) throw new Error("addCollider was not called");
    const passed: unknown = first[1];
    expect(passed).not.toHaveProperty("restitution");
    expect(passed).not.toHaveProperty("friction");
  });
});
