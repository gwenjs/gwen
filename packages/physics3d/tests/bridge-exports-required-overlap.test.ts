/**
 * A physics3d bridge that lacks `physics3d_overlap_shape` throws a `TypeError` that names it.
 * No real build lacks the export (the golden lists it), so the test hands the sub-module a
 * `partialBridge` fake; the present side runs on the real engine in
 * `packages/core/tests/integration-wasm/physics3d-overlap-shape.test.ts`. The same fixture
 * reaches the two scratch failure paths a real engine cannot: no engine, and a view that throws.
 */
import type { GwenEngine } from "@gwenjs/core";
import { describe, expect, it } from "vitest";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime } from "../src/plugin/bridge";
import { createPluginContext } from "../src/plugin/plugin-context";
import { createSpatialQueryMethods } from "../src/plugin/spatial-queries";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

const SCRATCH_PTR = 64;
const SCRATCH_BYTES = 64;

/** A wasm-mode context whose runtime records every `freeSharedBuffer` call into `frees`. */
function overlapFixture(engine: GwenEngine | null) {
  const bridge = partialBridge({});
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers), fakeEngine({}));
  const frees: Array<[number, number]> = [];
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => null,
    allocSharedBuffer: () => SCRATCH_PTR,
    freeSharedBuffer: (ptr, bytes) => {
      frees.push([ptr, bytes]);
    },
    getEntityGeneration: () => 0,
  };
  ctx.backendMode = "wasm";
  ctx.wasmBridge = bridge;
  ctx.coreBridge = runtime;
  ctx._engine = engine;
  const overlap = () =>
    createSpatialQueryMethods(ctx).overlapShape(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0, w: 1 },
      { type: "sphere", radius: 1 },
    );
  return { ctx, frees, overlap };
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe("overlapShape on a partial bridge", () => {
  it("throws a TypeError naming physics3d_overlap_shape instead of answering an empty list", () => {
    const { overlap } = overlapFixture(
      fakeEngine({ memory: { view: () => ({ array: new Uint32Array(16), dispose() {} }) } }),
    );

    const err = caught(overlap);

    expect(err).toBeInstanceOf(TypeError);
    expect(err instanceof TypeError ? err.message : "").toContain("physics3d_overlap_shape");
  });

  it("throws PHYSICS3D:NOT_INITIALIZED when the plugin has no engine", () => {
    const { overlap } = overlapFixture(null);

    expect(caught(overlap)).toMatchObject({
      code: "PHYSICS3D:NOT_INITIALIZED",
      message: expect.stringContaining("overlapShape() needs a live physics3d engine."),
    });
  });

  it("frees the buffer once and allocates again on the next call when the view cannot be created", () => {
    const viewError = new Error("view refused");
    const { ctx, frees, overlap } = overlapFixture(
      fakeEngine({
        memory: {
          view: () => {
            throw viewError;
          },
        },
      }),
    );

    expect(caught(overlap)).toBe(viewError);

    expect(frees).toEqual([[SCRATCH_PTR, SCRATCH_BYTES]]);
    expect(ctx.overlapScratchPtr).toBe(0);
    expect(caught(overlap)).toBe(viewError);
    expect(frees).toEqual([
      [SCRATCH_PTR, SCRATCH_BYTES],
      [SCRATCH_PTR, SCRATCH_BYTES],
    ]);
  });
});
