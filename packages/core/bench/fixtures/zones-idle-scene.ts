/** Scene of `bench/zones.bench.ts`: zones that never load. Stub: the real scene comes next. */
import type { GwenZoneStatus } from "@gwenjs/schema";

import { createEngine } from "../../src/node.js";

export const WARMUP_FRAMES = 2000;
export const TIMED_FRAMES = 1000;

export interface ZonesIdleRun {
  /** Milliseconds of the timed frames. */
  readonly ms: number;
  /** Status of every zone after the timed frames, before the engine stops. */
  readonly statuses: readonly GwenZoneStatus[];
  /** `zone:status` events heard during the whole run. */
  readonly events: number;
  readonly engine: Awaited<ReturnType<typeof createEngine>>;
}

export async function measureZonesIdle(_count: number): Promise<ZonesIdleRun> {
  const engine = await createEngine();
  return { ms: 0, statuses: [], events: 0, engine };
}
