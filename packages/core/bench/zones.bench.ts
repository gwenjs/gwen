/**
 * Idle cost of `useZones`: 1000 timed frames of a scene with 0, 100 and 1000 zones that are all
 * farther than `loadDistance` from the focus, so no zone ever loads. The scene is
 * `fixtures/zones-idle-scene.ts`.
 * Each count gives 5 samples. Each sample is one stdout line `ZONES_IDLE_MS <mode> <zones> <ms>`.
 *   pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/zones.bench.ts
 */
import { bench, describe } from "vitest";

import { measureZonesIdle, TIMED_FRAMES } from "./fixtures/zones-idle-scene.js";

const SAMPLES = 5;
const MODE = __GWEN_DEV__ ? "dev" : "prod";

describe("useZones idle", () => {
  for (const count of [0, 100, 1000]) {
    bench(
      `${count} far zones, ${TIMED_FRAMES} frames`,
      async () => {
        const run = await measureZonesIdle(count);
        process.stdout.write(`ZONES_IDLE_MS ${MODE} ${count} ${run.ms}\n`);
      },
      { iterations: SAMPLES, warmupIterations: 0, warmupTime: 0, time: 0 },
    );
  }
});
