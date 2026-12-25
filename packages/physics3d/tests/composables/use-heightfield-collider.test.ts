import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createPhysics3DRig, type Physics3DRig } from "./g4-rig";
import { nextColliderId } from "../../src/composables/collider-id.js";
import { useHeightfieldCollider } from "../../src/composables/use-heightfield-collider.js";

const makeHeights = (n: number) => new Float32Array(n);

describe("useHeightfieldCollider", () => {
  let rig: Physics3DRig;

  beforeEach(async () => {
    rig = await createPhysics3DRig();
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

  it("calls addCollider with correct heightfield shape", async () => {
    const heights = makeHeights(9); // 3×3
    await rig.inActor(() =>
      useHeightfieldCollider({ heights, rows: 3, cols: 3, scaleX: 10, scaleY: 2, scaleZ: 10 }),
    );

    expect(added(0)).toMatchObject({
      shape: {
        type: "heightfield",
        heights,
        rows: 3,
        cols: 3,
        scaleX: 10,
        scaleY: 2,
        scaleZ: 10,
      },
    });
  });

  it("uses scaleX/Y/Z defaults of 1 when omitted", async () => {
    const heights = makeHeights(4); // 2×2
    await rig.inActor(() => useHeightfieldCollider({ heights, rows: 2, cols: 2 }));

    expect(added(0)).toMatchObject({ shape: { scaleX: 1, scaleY: 1, scaleZ: 1 } });
  });

  it("handle.colliderId equals the value from nextColliderId()", async () => {
    const { result: handle } = await rig.inActor(() =>
      useHeightfieldCollider({ heights: makeHeights(4), rows: 2, cols: 2 }),
    );
    // The engine counter starts at 65536 and the handle took its first id: the next one follows it.
    expect(handle.colliderId).toBe(65536);
    expect(added(0).colliderId).toBe(handle.colliderId);
    expect(rig.engine.run(() => nextColliderId())).toBe(handle.colliderId + 1);
  });

  it("handle.remove() calls removeCollider with entityId and colliderId", async () => {
    const { entity, result: handle } = await rig.inActor(() =>
      useHeightfieldCollider({ heights: makeHeights(4), rows: 2, cols: 2 }),
    );
    handle.remove();
    expect(rig.calls.removeCollider.map((call) => call.args)).toEqual([
      [entity, handle.colliderId],
    ]);
  });

  it("handle.update() calls removeCollider then addCollider with new heights", async () => {
    const original = makeHeights(9);
    const { entity, result: handle } = await rig.inActor(() =>
      useHeightfieldCollider({
        heights: original,
        rows: 3,
        cols: 3,
        scaleX: 10,
        scaleY: 1,
        scaleZ: 10,
      }),
    );
    const removedBefore = rig.calls.removeCollider.length;
    const addedBefore = rig.calls.addCollider.length;

    const updated = new Float32Array(9);
    updated[4] = 5.0;
    handle.update(updated);

    expect(rig.calls.removeCollider.slice(removedBefore).map((call) => call.args)).toEqual([
      [entity, handle.colliderId],
    ]);
    expect(rig.calls.addCollider).toHaveLength(addedBefore + 1);
    expect(added(addedBefore)).toMatchObject({
      shape: { heights: updated },
      colliderId: handle.colliderId,
    });
  });

  it("passes friction, restitution, layer, mask to addCollider", async () => {
    const heights = makeHeights(4);
    await rig.inActor(() =>
      useHeightfieldCollider({
        heights,
        rows: 2,
        cols: 2,
        friction: 0.8,
        restitution: 0.1,
        layer: 0b0001,
        mask: 0b1110,
      }),
    );

    expect(added(0)).toMatchObject({
      friction: 0.8,
      restitution: 0.1,
      layer: 0b0001,
      mask: 0b1110,
    });
  });
});
