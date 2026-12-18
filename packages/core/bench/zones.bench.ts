/**
 * Idle cost of `useZones`: 1000 timed frames of a scene with 0, 100 and 1000 zones that are all
 * farther than `loadDistance` from the focus, so no zone ever loads.
 * Each count gives 5 samples. Each sample is one stdout line `ZONES_IDLE_MS <mode> <zones> <ms>`.
 *   pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/zones.bench.ts
 */
import { bench, describe } from "vitest";

import { startScenes } from "../src/bootstrap.js";
import { createEngine } from "../src/node.js";
import { defineScene } from "../src/scene-entry.js";
import { defineZone, useZones } from "../src/zone-entry.js";
import type { ZoneDefinition } from "../src/zone-entry.js";

const WARMUP_FRAMES = 2000;
const TIMED_FRAMES = 1000;
const SAMPLES = 5;
const MODE = __GWEN_DEV__ ? "dev" : "prod";

/** Timed frames of a scene that streams `count` zones, all far from the focus. Milliseconds. */
export async function measureZonesIdle(count: number): Promise<number> {
  const engine = await createEngine();
  try {
    const zones: ZoneDefinition<unknown>[] = [];
    for (let index = 0; index < count; index += 1) {
      zones.push(
        defineZone(`Far${index}`, {
          area: { x: 10_000 + index * 100, y: 0, width: 100, height: 100 },
          setup: () => {},
        }),
      );
    }
    const World = defineScene("World", () => {
      useZones(zones, { focus: () => ({ x: 0, y: 0 }), loadDistance: 50 });
    });
    await startScenes(engine, (registry) => registry.register(World), "World");
    await engine.startExternal();
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) await engine.advance(1 / 60);
    const started = performance.now();
    for (let frame = 0; frame < TIMED_FRAMES; frame += 1) await engine.advance(1 / 60);
    return performance.now() - started;
  } finally {
    if (engine.state !== "stopped") await engine.stop();
  }
}

describe("useZones idle", () => {
  for (const count of [0, 100, 1000]) {
    bench(
      `${count} far zones, ${TIMED_FRAMES} frames`,
      async () => {
        const elapsed = await measureZonesIdle(count);
        process.stdout.write(`ZONES_IDLE_MS ${MODE} ${count} ${elapsed}\n`);
      },
      { iterations: SAMPLES, warmupIterations: 0, warmupTime: 0, time: 0 },
    );
  }
});
