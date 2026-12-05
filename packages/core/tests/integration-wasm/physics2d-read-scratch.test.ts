/**
 * `physics_read_position` and `physics_read_linear_velocity` write this engine's
 * scratch. The three `f32` are read through a view on the real linear memory.
 */
import { describe, expect, it } from "vitest";

import type { WasmEnginePhysics2D } from "../../src/engine/wasm-bridge-types.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const DYNAMIC = 1;

function linearMemory(handle: RealEngineHandle): WebAssembly.Memory {
  const memory = handle.bridge.getLinearMemory();
  expect(memory).toBeInstanceOf(WebAssembly.Memory);
  if (!(memory instanceof WebAssembly.Memory)) {
    throw new Error("expected linear memory");
  }
  return memory;
}

function physics2d(handle: RealEngineHandle): WasmEnginePhysics2D {
  const bridge = handle.bridge.getPhysicsBridge();
  if (!("physics_read_position" in bridge)) {
    throw new Error("expected the physics2d bridge");
  }
  return bridge;
}

/** Three `f32` at the engine's scratch. `>>> 0` is the glue's u32 address. */
function scratchView(memory: WebAssembly.Memory, bridge: WasmEnginePhysics2D): Float32Array {
  const ptr = bridge.physics_get_read_scratch_ptr() >>> 0;
  return new Float32Array(memory.buffer, ptr, 3);
}

function cells(view: Float32Array): [number, number, number] {
  const x = view[0];
  const y = view[1];
  const z = view[2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new Error("read scratch view is shorter than 3");
  }
  return [x, y, z];
}

function thrown(run: () => void): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe("physics2d read scratch", () => {
  it("a body pose and its velocity are read through the scratch view", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
    try {
      const bridge = physics2d(handle);
      bridge.physics_init(0, 0, 8);
      const body = handle.bridge.createEntity();
      bridge.add_entity_transform(body.index, 3, -4, 0.5, 1, 1);
      bridge.physics_add_rigid_body(body.index, null, null, DYNAMIC, 1, 1, 0, 0, 0, 0);

      const memory = linearMemory(handle);
      expect(bridge.physics_read_position(body.index)).toBe(true);
      const view = scratchView(memory, bridge);
      const pose = cells(view);
      expect(pose).toEqual(cells(bridge.physics_get_position(body.index)));
      expect(pose[0]).toBe(3);
      expect(pose[1]).toBe(-4);
      expect(pose[2]).toBeCloseTo(0.5, 4);

      expect(bridge.physics_set_linear_velocity(body.index, 2.5, -1.5)).toBe(1);
      expect(bridge.physics_read_linear_velocity(body.index)).toBe(true);
      const velocity = cells(scratchView(linearMemory(handle), bridge));
      const reported = bridge.physics_get_linear_velocity(body.index);
      expect([velocity[0], velocity[1]]).toEqual([reported[0], reported[1]]);
      expect(velocity[0]).toBe(2.5);
      expect(velocity[1]).toBe(-1.5);
      expect(velocity[2]).toBe(pose[2]);
    } finally {
      await handle.dispose();
    }
  });

  it("an entity without a body returns false and leaves the view unchanged", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
    try {
      const bridge = physics2d(handle);
      bridge.physics_init(0, 0, 8);
      bridge.physics_add_rigid_body(1, 5, 6, DYNAMIC, 1, 1, 0, 0, 0, 0);
      const bare = handle.bridge.createEntity();
      expect(bare.index).not.toBe(1);

      const memory = linearMemory(handle);
      expect(bridge.physics_read_position(1)).toBe(true);
      const view = scratchView(memory, bridge);
      const before = cells(view);
      expect(before).toEqual([5, 6, 0]);

      expect(bridge.physics_read_position(bare.index)).toBe(false);
      expect(cells(view)).toEqual(before);
      expect(bridge.physics_read_linear_velocity(bare.index)).toBe(false);
      expect(cells(view)).toEqual(before);
    } finally {
      await handle.dispose();
    }
  });

  it("a read before physics_init throws PHYSICS2D:NOT_INITIALIZED", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
    try {
      const bridge = physics2d(handle);
      const memory = linearMemory(handle);
      const before = cells(scratchView(memory, bridge));
      expect(before).toEqual([0, 0, 0]);

      expect(thrown(() => bridge.physics_read_position(1))).toMatchObject({
        code: "PHYSICS2D:NOT_INITIALIZED",
        message: "physics world is not initialized",
      });
      expect(thrown(() => bridge.physics_read_linear_velocity(1))).toMatchObject({
        code: "PHYSICS2D:NOT_INITIALIZED",
        message: "physics world is not initialized",
      });
      expect(cells(scratchView(memory, bridge))).toEqual(before);
    } finally {
      await handle.dispose();
    }
  });

  it("two engines in one instance keep their own scratch", async () => {
    const handleA = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
    try {
      const handleB = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
      try {
        const memoryA = linearMemory(handleA);
        const memoryB = linearMemory(handleB);
        expect(memoryB).toBe(memoryA);

        const bridgeA = physics2d(handleA);
        const bridgeB = physics2d(handleB);
        bridgeA.physics_init(0, 0, 8);
        bridgeB.physics_init(0, 0, 8);
        bridgeA.physics_add_rigid_body(1, 1, 2, DYNAMIC, 1, 1, 0, 0, 0, 0);
        bridgeB.physics_add_rigid_body(1, -3, -4, DYNAMIC, 1, 1, 0, 0, 0, 0);

        const ptrA = bridgeA.physics_get_read_scratch_ptr() >>> 0;
        const ptrB = bridgeB.physics_get_read_scratch_ptr() >>> 0;
        expect(ptrA).not.toBe(ptrB);

        expect(bridgeA.physics_read_position(1)).toBe(true);
        const viewA = new Float32Array(memoryA.buffer, ptrA, 3);
        expect(cells(viewA)).toEqual([1, 2, 0]);

        expect(bridgeB.physics_read_position(1)).toBe(true);
        expect(cells(viewA)).toEqual([1, 2, 0]);
        expect(cells(new Float32Array(memoryB.buffer, ptrB, 3))).toEqual([-3, -4, 0]);
      } finally {
        await handleB.dispose();
      }
    } finally {
      await handleA.dispose();
    }
  });
});
