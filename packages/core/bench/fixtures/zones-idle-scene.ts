/**
 * Scene of `bench/zones.bench.ts`: `count` zones, all farther than `loadDistance` from the focus,
 * so none loads. Entered through `startScenes`, then 2000 warmup frames and 1000 timed frames.
 */
import type { GwenZoneStatus } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { createEngine } from "../../src/node.js";
import { defineScene } from "../../src/scene-entry.js";
import { defineZone, useZones } from "../../src/zone-entry.js";
import type { UseZonesStreamer, ZoneDefinition } from "../../src/zone-entry.js";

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

/** Run the idle scene with `count` far zones. The engine is stopped when this returns. */
export async function measureZonesIdle(count: number): Promise<ZonesIdleRun> {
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
    const held: { streamer: UseZonesStreamer | null } = { streamer: null };
    const World = defineScene("World", () => {
      held.streamer = useZones(zones, { focus: () => ({ x: 0, y: 0 }), loadDistance: 50 });
    });
    let events = 0;
    engine.hooks.hook("zone:status", () => {
      events += 1;
    });
    await startScenes(engine, (registry) => registry.register(World), "World");
    await engine.startExternal();
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) await engine.advance(1 / 60);
    const started = performance.now();
    for (let frame = 0; frame < TIMED_FRAMES; frame += 1) await engine.advance(1 / 60);
    const ms = performance.now() - started;
    const active = held.streamer;
    const statuses = zones.map((zone) =>
      active === null ? "loading" : active.status(zone.zoneName),
    );
    return { ms, statuses, events, engine };
  } finally {
    if (engine.state !== "stopped") await engine.stop();
  }
}
