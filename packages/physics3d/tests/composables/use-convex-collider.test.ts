import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createPhysics3DRig, type Physics3DRig } from "./g4-rig";
import { useConvexCollider } from "../../src/composables/use-convex-collider.js";

describe("useConvexCollider", () => {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  let rig: Physics3DRig;

  beforeEach(async () => {
    rig = await createPhysics3DRig({ layers: { player: 0, a: 1 } });
  });

  afterEach(async () => {
    await rig.dispose();
  });

  /** The collider options (second argument) of recorded addCollider call `n`. */
  function added(n: number) {
    const call = rig.calls.addCollider[n];
    if (call === undefined) throw new Error(`expected addCollider call ${n}`);
    return call.args[1];
  }

  it("calls addCollider with shape.type === convex", async () => {
    await rig.inActor(() => useConvexCollider({ vertices }));
    expect(added(0).shape.type).toBe("convex");
  });

  it("vertices are forwarded as the same reference", async () => {
    await rig.inActor(() => useConvexCollider({ vertices }));
    const shape = added(0).shape;
    if (shape.type !== "convex") throw new Error("expected a convex shape");
    expect(shape.vertices).toBe(vertices);
  });

  it("handle.colliderId is a number", async () => {
    const { result: handle } = await rig.inActor(() => useConvexCollider({ vertices }));
    expect(typeof handle.colliderId).toBe("number");
  });

  it("handle.remove() calls removeCollider with the correct colliderId", async () => {
    const { entity, result: handle } = await rig.inActor(() => useConvexCollider({ vertices }));
    const cid = handle.colliderId;
    handle.remove();
    expect(rig.calls.removeCollider.map((call) => call.args)).toEqual([[entity, cid]]);
  });

  it("passes isSensor and material to addCollider", async () => {
    await rig.inActor(() => useConvexCollider({ vertices, isSensor: true, material: "rubber" }));
    expect(added(0)).toMatchObject({ isSensor: true, material: "rubber" });
  });

  it("passes layer and mask to addCollider", async () => {
    await rig.inActor(() => {
      useConvexCollider({ vertices, layer: 2, mask: 1 });
      useConvexCollider({ vertices });
    });
    expect(added(0)).toMatchObject({ layer: 2, mask: 1 });
    expect(added(1)).not.toHaveProperty("layer");
    expect(added(1)).not.toHaveProperty("mask");
  });

  it("accepts a layer name, an array and layer 0", async () => {
    await rig.inActor(() => {
      useConvexCollider({ vertices, layer: "player", mask: ["a", 4] });
      useConvexCollider({ vertices, layer: 0, mask: [] });
    });
    expect(added(0)).toMatchObject({ layer: "player", mask: ["a", 4] });
    expect(added(1)).toMatchObject({ layer: 0, mask: [] });
  });

  it("passes restitution and friction to addCollider, an explicit 0 included, and leaves them out when omitted", async () => {
    await rig.inActor(() => {
      useConvexCollider({ vertices, restitution: 0, friction: 0 });
      useConvexCollider({ vertices, material: "rubber", restitution: 0.7, friction: 2 });
      useConvexCollider({ vertices });
    });
    expect(added(0)).toMatchObject({ restitution: 0, friction: 0 });
    expect(added(1)).toMatchObject({ material: "rubber", restitution: 0.7, friction: 2 });
    expect(added(2)).not.toHaveProperty("restitution");
    expect(added(2)).not.toHaveProperty("friction");
  });
});
