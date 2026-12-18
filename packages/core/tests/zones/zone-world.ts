import { expect } from "vitest";
import * as actor from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenErrorPayload } from "@gwenjs/schema";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import type { ZoneContext } from "../../src/zone-entry.js";
import { boot, manifestOf } from "../scene/support/scene-nav-harness.js";
import { ZONE_ENTRY_FILE, defineZoneOf, useZonesOf } from "./zone-support.js";
import type { UseZones } from "./zone-support.js";

// Helpers of the useZones tests: a row of zones with rocks, and a started scene that streams it.
export * from "../scene/support/scene-nav-harness.js";
export type Streamer = ReturnType<UseZones>;
export type StreamOptions = Parameters<UseZones>[1];
export const entities = (engine: GwenEngine): number => engine.getStats().entityCount;

/** `count` zones side by side (zone i covers x in [i*100, i*100+100]), `rocks` rocks each. */
export async function row(
  count: number,
  rocks: number,
  extra: (zone: ZoneContext<unknown>) => void = () => {},
  zoneOptions: Record<string, unknown> = {},
) {
  const define = await defineZoneOf(ZONE_ENTRY_FILE);
  const Rock = actor.definePrefab([]);
  const Rocks = actor.defineLayout(() => {
    const refs: Record<string, ReturnType<typeof actor.placePrefab>> = {};
    for (let i = 0; i < rocks; i += 1) refs[`r${i}`] = actor.placePrefab(Rock);
    return refs;
  });
  const zones = Array.from({ length: count }, (_, i) =>
    define(`Z${i}`, {
      area: { x: i * 100, y: 0, width: 100, height: 100 },
      setup(zone) {
        if (rocks > 0) actor.useLayout(Rocks);
        extra(zone);
      },
      ...zoneOptions,
    }),
  );
  const focus = { x: 50, y: 50 };
  const focusCalls = { count: 0 };
  const watched = () => {
    focusCalls.count += 1;
    return focus;
  };
  return {
    zones,
    names: zones.map((zone) => zone.zoneName),
    focus,
    focusCalls,
    options: (more: Partial<StreamOptions> = {}): StreamOptions => ({
      focus: watched,
      loadDistance: 20,
      unloadDistance: 60,
      ...more,
    }),
  };
}

export async function launch(
  count: number,
  rocks: number,
  config: {
    extra?: (zone: ZoneContext<unknown>) => void;
    zoneOptions?: Record<string, unknown>;
    before?: (world: Awaited<ReturnType<typeof row>>) => void;
  } = {},
) {
  const engine = await boot();
  const world = await row(count, rocks, config.extra, config.zoneOptions);
  const useZones = await useZonesOf(ZONE_ENTRY_FILE);
  let streamer: Streamer | undefined;
  const World = defineScene("World", () => {
    config.before?.(world);
    streamer = useZones(world.zones, world.options());
  });
  const Away = defineScene("Away", () => {});
  await startScenes(engine, manifestOf(World, Away), "World");
  const errors: GwenErrorPayload[] = [];
  engine.errors.on((event) => void errors.push(event));
  const started = streamer ?? expect.fail("the World scene did not run");
  return { engine, world, streamer: started, errors };
}
