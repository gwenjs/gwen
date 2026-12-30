/** @file A game whose WASM memory grew once allocates no more in a step than before. */
import { expect, test } from "vitest";
import { createRealEngine, measureAllocations, type RealEngineHandle } from "@gwenjs/core/testing";

const FRAMES = 4000;
const REPEATS = 15;
const WARMUP = 5;
const STEP = 1 / 60;

async function bytesPerStep({ engine }: RealEngineHandle): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(
      async () => {
        for (let i = 0; i < FRAMES; i += 1) await engine.advance(STEP);
      },
      { warmup: WARMUP, ops: FRAMES },
    );
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  return samples.sort((a, b) => a - b)[samples.length >> 1] ?? Number.NaN;
}

test("a step costs no more after the WASM memory grew", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
  try {
    await handle.advance(1, STEP);
    await bytesPerStep(handle); // the first rounds read lower than all the later ones
    const before = await bytesPerStep(handle);
    handle.engine.memory.linearMemory()?.grow(1);
    await handle.advance(1, STEP);
    expect(handle.engine.memory.epoch).toBe(1); // the engine saw the growth
    const after = await bytesPerStep(handle);
    process.stdout.write(
      `bytes per step: ${String(before)} before the growth, ${String(after)} after\n`,
    );
    expect(after - before).toBeLessThan(32);
  } finally {
    await handle.dispose();
  }
}, 300_000);
