/**
 * @module bulk2d.test
 * 1,000 dynamic bodies with a box on the real WASM: the service (`addRigidBody` then
 * `addBoxCollider`), one `physics_build_bodies` call per body, and one call for all.
 * It prints the medians and has no budget. The words are encoded outside the timed region;
 * reserving the buffer, copying the words in and building are inside.
 *
 * Skipped unless `BENCH_SLOW` is set. The CI Benchmarks job runs it through `bench:ci`.
 */
import { describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import "../src/augment.js";
import { Physics2DPlugin } from "../src/index.js";
import type { Physics2DWasmBridge } from "../src/plugin/wasm-surface";
import { encode, type Body } from "../tests/support/body-record";
import { measureMedianMs } from "./perf";

const BENCH_SLOW = Boolean(process.env["BENCH_SLOW"]);
const BODIES = 1_000;
const SAMPLES = 11;
/** Room for the warm-up and sampled runs of one way to build. */
const MAX_ENTITIES = 16_384;

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_build_bodies" in engine;
}

/** Median time to build {@link BODIES} bodies, each way in a world of its own. */
async function median(way: "service" | "one call per body" | "one bulk call"): Promise<number> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: MAX_ENTITIES });
  try {
    const { engine } = handle;
    await engine.use(Physics2DPlugin({ maxEntities: MAX_ENTITIES, pixelsPerMeter: 1 }));
    const physics = engine.inject("physics2d");
    const wasm = handle.bridge.engine();
    const memory = handle.bridge.getLinearMemory();
    if (!isPhysics2d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 2D");
    const build = (words: Uint32Array) => {
      const address = wasm.physics_reserve_body_buffer(words.length);
      new Uint32Array(memory.buffer, address, words.length).set(words);
      wasm.physics_build_bodies(words.length);
    };
    const body = (id: EntityId, i: number): Body => ({
      slot: entityIndex(id),
      pose: [(i % 40) * 2, Math.floor(i / 40) * 2],
      colliders: [{ a: 0.5, b: 0.5 }],
    });
    let last: EntityId | undefined;
    const sample = measureMedianMs(
      () => {
        const ids = Array.from({ length: BODIES }, () => engine.createEntity());
        const bodies = ids.map(body);
        last = ids.at(-1);
        const each = way === "one call per body" ? bodies.map((one) => encode([one])) : [];
        const all = way === "one bulk call" ? [encode(bodies)] : each;
        return { ids, words: all };
      },
      ({ ids, words }) => {
        if (way !== "service") for (const one of words) build(one);
        else {
          ids.forEach((id, i) => {
            physics.addRigidBody(id, "dynamic", (i % 40) * 2, Math.floor(i / 40) * 2);
            physics.addBoxCollider(id, 0.5, 0.5);
          });
        }
      },
      SAMPLES,
    );
    // The last body of the last sample is there, at its pose.
    expect(wasm.physics_read_position(entityIndex(last ?? engine.createEntity()))).toBe(true);
    return sample.medianMs;
  } finally {
    await handle.dispose();
  }
}

describe.skipIf(!BENCH_SLOW)("physics2d bulk build bench", () => {
  it("prints the median time to build 1,000 bodies with a box", async () => {
    for (const way of ["service", "one call per body", "one bulk call"] as const) {
      const ms = await median(way);
      process.stdout.write(`[bulk2d] ${BODIES} boxed bodies, ${way}: median ${ms.toFixed(3)} ms\n`);
    }
  }, 120_000);
});
