/**
 * A physics3d bridge that lacks `physics3d_overlap_shape` throws a `TypeError` that names it.
 * No real build lacks the export (the golden lists it), so the test hands the sub-module a
 * `partialBridge` fake; the present side runs on the real engine in
 * `packages/core/tests/integration-wasm/physics3d-overlap-shape.test.ts`.
 */
import { expect, it } from "vitest";

import { buildLayerRegistry, normalizePhysics3DConfig } from "../src/config";
import type { Physics3DBridgeRuntime } from "../src/plugin/bridge";
import { createPluginContext } from "../src/plugin/plugin-context";
import { createSpatialQueryMethods } from "../src/plugin/spatial-queries";
import { fakeEngine } from "./support/fake-engine";
import { partialBridge } from "./support/partial-bridge";

it("overlapShape throws a TypeError naming physics3d_overlap_shape instead of answering an empty list", () => {
  const bridge = partialBridge({});
  const cfg = normalizePhysics3DConfig({});
  const ctx = createPluginContext(cfg, buildLayerRegistry(cfg.layers));
  const runtime: Physics3DBridgeRuntime = {
    variant: "physics3d",
    getPhysicsBridge: () => bridge,
    getLinearMemory: () => null,
    allocSharedBuffer: () => 64,
    freeSharedBuffer: () => undefined,
    getEntityGeneration: () => 0,
  };
  ctx.backendMode = "wasm";
  ctx.wasmBridge = bridge;
  ctx.coreBridge = runtime;
  ctx._engine = fakeEngine({
    memory: { view: () => ({ array: new Uint32Array(16), dispose() {} }) },
  });

  let err: unknown;
  try {
    createSpatialQueryMethods(ctx).overlapShape(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0, w: 1 },
      { type: "sphere", radius: 1 },
    );
  } catch (caught: unknown) {
    err = caught;
  }

  expect(err).toBeInstanceOf(TypeError);
  expect(err instanceof TypeError ? err.message : "").toContain("physics3d_overlap_shape");
});
