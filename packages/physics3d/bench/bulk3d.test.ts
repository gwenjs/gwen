/**
 * @module bulk3d.test
 * 1,000 dynamic bodies with a box on the real WASM: the service (`createBody` then
 * `addCollider`), one `physics3d_build_bodies` call per body, and one call for all.
 * It prints the medians and has no budget. The words are encoded outside the timed region;
 * reserving the buffer, copying the words in and building are inside.
 *
 * Skipped unless `BENCH_SLOW` is set. The CI Benchmarks job runs it through `bench:ci`.
 */
import { describe, expect, it } from "vitest";
import type { EntityId } from "#gwen/core";
import { entityIndex } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import "../src/augment.js";
import { Physics3DPlugin } from "../src/plugin/index.js";
import type { Physics3DWasmBridge } from "../src/plugin/bridge";
import { encode, type Body } from "../tests/support/body-record";
import { measureMedianMs } from "./perf";

const BENCH_SLOW = Boolean(process.env["BENCH_SLOW"]);
const BODIES = 1_000;
const SAMPLES = 11;
/** Room for the warm-up and sampled runs of one way to build. */
const MAX_ENTITIES = 16_384;

function isPhysics3d(engine: object): engine is Physics3DWasmBridge {
  return "physics3d_build_bodies" in engine;
}

const x = (i: number) => (i % 40) * 2;
const z = (i: number) => Math.floor(i / 40) * 2;

/** Median time to build {@link BODIES} bodies, each way in a world of its own. */
async function median(way: "service" | "one call per body" | "one bulk call"): Promise<number> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: MAX_ENTITIES });
  try {
    const { engine } = handle;
    await engine.use(Physics3DPlugin({ maxEntities: MAX_ENTITIES }));
    const physics = engine.inject("physics3d");
    const wasm = handle.bridge.engine();
    const memory = handle.bridge.getLinearMemory();
    if (!isPhysics3d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 3D");
    const build = (words: Uint32Array) => {
      const address = wasm.physics3d_reserve_body_buffer(words.length);
      new Uint32Array(memory.buffer, address, words.length).set(words);
      wasm.physics3d_build_bodies(words.length);
    };
    const body = (id: EntityId, i: number): Body => ({
      slot: entityIndex(id),
      pose: [x(i), 0, z(i)],
      colliders: [{ a: 0.5, b: 0.5, c: 0.5 }],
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
            physics.createBody(id, { initialPosition: { x: x(i), y: 0, z: z(i) } });
            physics.addCollider(id, { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } });
          });
        }
      },
      SAMPLES,
    );
    // The last body of the last sample is there, at its pose.
    const state = wasm.physics3d_get_body_state(entityIndex(last ?? engine.createEntity()));
    expect([...state.slice(0, 3)]).toEqual([x(BODIES - 1), 0, z(BODIES - 1)]);
    return sample.medianMs;
  } finally {
    await handle.dispose();
  }
}

describe.skipIf(!BENCH_SLOW)("physics3d bulk build bench", () => {
  it("prints the median time to build 1,000 bodies with a box", async () => {
    for (const way of ["service", "one call per body", "one bulk call"] as const) {
      const ms = await median(way);
      process.stdout.write(`[bulk3d] ${BODIES} boxed bodies, ${way}: median ${ms.toFixed(3)} ms\n`);
    }
  }, 120_000);
});
