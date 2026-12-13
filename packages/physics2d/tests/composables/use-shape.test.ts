/**
 * @file useShape() composable tests.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { physicsRig, type PhysicsRig } from "../support/g5-physics-rig";
import { useShape } from "../../src/composables/use-shape.js";
import { ShapeComponent } from "../../src/shape-component.js";

describe("useShape", () => {
  let rig: PhysicsRig;

  beforeEach(async () => {
    rig = await physicsRig();
  });

  afterEach(async () => {
    await rig.stop();
  });

  /** The Shape component the actor ended up with, read back from the real engine. */
  async function shapeAfter(options: Parameters<typeof useShape>[0]) {
    const { entityId } = await rig.mount(() => useShape(options));
    return rig.engine.getComponent(entityId, ShapeComponent);
  }

  it("calls engine.addComponent with the ShapeComponent", async () => {
    const { entityId } = await rig.mount(() => useShape({ w: 100, h: 50 }));
    expect(rig.engine.hasComponent(entityId, ShapeComponent)).toBe(true);
    expect(ShapeComponent.name).toBe("Shape");
  });

  it("passes w and h values to the component", async () => {
    expect(await shapeAfter({ w: 200, h: 80 })).toMatchObject({ w: 200, h: 80 });
  });

  it("passes radius value to the component", async () => {
    expect(await shapeAfter({ radius: 32 })).toMatchObject({ radius: 32 });
  });

  it("passes depth value to the component", async () => {
    expect(await shapeAfter({ depth: 16 })).toMatchObject({ depth: 16 });
  });

  it("defaults w, h, radius and depth to 0 when not provided", async () => {
    expect(await shapeAfter({})).toEqual({ w: 0, h: 0, radius: 0, depth: 0 });
  });

  it("defaults missing fields to 0 when only some are provided", async () => {
    expect(await shapeAfter({ w: 64 })).toEqual({ w: 64, h: 0, radius: 0, depth: 0 });
  });

  it("uses the entity id from useEntityId", async () => {
    const first = await rig.mount(() => useShape({ w: 10 }));
    const second = await rig.mount(() => useShape({ w: 20 }));
    expect(second.entityId).not.toBe(first.entityId);
    expect(rig.engine.getComponent(first.entityId, ShapeComponent)).toMatchObject({ w: 10 });
    expect(rig.engine.getComponent(second.entityId, ShapeComponent)).toMatchObject({ w: 20 });
  });

  it("passes all four fields together correctly", async () => {
    expect(await shapeAfter({ w: 800, h: 32, radius: 5, depth: 10 })).toEqual({
      w: 800,
      h: 32,
      radius: 5,
      depth: 10,
    });
  });
});
