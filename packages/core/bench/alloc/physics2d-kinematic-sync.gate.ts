import { expect, test } from "vitest";

import { defineComponent, Types } from "../../src/index";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../../physics2d/src/systems";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

const DT = 1 / 60;
const FRAMES = 12;
const REPEATS = 15;
const WARMUP_WINDOWS = 3;
const SMALL = 200;
const LARGE = 1000;

/**
 * Highest accepted heap bytes per kinematic body per frame: the slope between two body counts, so
 * the engine's own per-frame floor cancels. Measured on Node 22, real `physics2d` WASM, median of
 * 15 GC-free windows, five runs: -0.07 B (7 618 B per frame at 200 bodies, 7 564 at 1 000) when the
 * sync reads chunk columns, 295.8 B on the base (67 286 and 303 933), where each body made a
 * live-query accessor with its iterator result (176 B) and a component snapshot (120 B). Either
 * alone is over this limit. The limit is the `bytesPerEntityFrame` margin of
 * `alloc-thresholds.json`. Lower it from measured runs only.
 */
const MAX_BYTES_PER_BODY = 8;

const Position2D = defineComponent({
  name: "KinematicSyncGatePosition",
  schema: { x: Types.f32, y: Types.f32 },
});

/** Median heap bytes per frame of a real physics2d engine that syncs `bodies` kinematic bodies. */
async function bytesPerFrame(bodies: number): Promise<number> {
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: bodies + 64,
    physicsHz: 60,
  });
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: bodies + 64, gravity: { x: 0, y: 0 } }));
    await handle.engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
    const physics = handle.engine.inject("physics2d");
    for (let i = 0; i < bodies; i++) {
      const id = handle.engine.createEntity();
      handle.engine.addComponent(id, Position2D, { x: i, y: 2 * i });
      physics.addRigidBody(id, "kinematic", 0, 0);
    }
    await handle.advance(2, DT);
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(
        async () => {
          await handle.advance(FRAMES, DT);
        },
        { warmup: WARMUP_WINDOWS, ops: FRAMES },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    samples.sort((a, b) => a - b);
    const mid = samples.length >> 1;
    return samples.length % 2 === 1
      ? (samples[mid] ?? Number.NaN)
      : ((samples[mid - 1] ?? Number.NaN) + (samples[mid] ?? Number.NaN)) / 2;
  } finally {
    await handle.dispose();
  }
}

test("the kinematic sync allocates no bytes per body per frame", async () => {
  const small = await bytesPerFrame(SMALL);
  const large = await bytesPerFrame(LARGE);
  const slope = (large - small) / (LARGE - SMALL);
  expect(
    slope,
    `kinematic sync measured ${String(slope)} bytes per body per frame (${String(small)} at ${String(SMALL)}, ${String(large)} at ${String(LARGE)})`,
  ).toBeLessThanOrEqual(MAX_BYTES_PER_BODY);
}, 300_000);
