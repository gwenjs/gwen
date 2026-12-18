import { expect } from "vitest";
import * as actor from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenErrorPayload } from "@gwenjs/schema";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import type { ZoneContext } from "../../src/zone-entry.js";
import { boot, frames, manifestOf } from "../scene/support/scene-nav-harness.js";
import { ZONE_ENTRY_FILE, defineZoneOf, useZonesOf } from "./zone-support.js";
import type { UseZones } from "./zone-support.js";

// Helpers of the useZones tests: a row of zones with rocks, and a started scene that streams it.
export * from "../scene/support/scene-nav-harness.js";
export type Streamer = ReturnType<UseZones>;
export type StreamOptions = Parameters<UseZones>[1];
export type Streaming = Partial<StreamOptions> & { readonly chunkSize?: number };
export const entities = (engine: GwenEngine): number => engine.getStats().entityCount;
export const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Entities spawned in each of the next `count` frames, as `a,b,c`. */
export async function spawnsPer(engine: GwenEngine, count: number): Promise<string> {
  const spawned: number[] = [];
  for (let frame = 0; frame < count; frame += 1) {
    const before = entities(engine);
    await frames(engine, 1);
    spawned.push(entities(engine) - before);
  }
  return spawned.join();
}

/** Move the focus to `x`, then run `count` frames. */
export async function visit(
  engine: GwenEngine,
  world: { readonly focus: { x: number } },
  x: number,
  count = 4,
): Promise<void> {
  world.focus.x = x;
  await frames(engine, count);
}

/** Add one to `state.visits` and return it. -1 when `state` is no `{ visits }` counter. */
export function visits(state: unknown): number {
  if (typeof state !== "object" || state === null || !("visits" in state)) return -1;
  if (typeof state.visits !== "number") return -1;
  state.visits += 1;
  return state.visits;
}

/**
 * The kept state of a zone. A streamer with no `stateOf` gives a text instead of throwing, so the
 * assertion of the test fails and not the read.
 */
export function stateOf(streamer: Streamer, name: string): unknown {
  if (!("stateOf" in streamer) || typeof streamer.stateOf !== "function") return "no stateOf";
  return streamer.stateOf(name);
}

/** A layout of `count` rocks. */
export function rocksLayout(count: number) {
  const Rock = actor.definePrefab([]);
  return actor.defineLayout(() => {
    const refs: Record<string, ReturnType<typeof actor.placePrefab>> = {};
    for (let i = 0; i < count; i += 1) refs[`r${i}`] = actor.placePrefab(Rock);
    return refs;
  });
}

/** `count` zones side by side (zone i covers x in [i*100, i*100+100]), `rocks` rocks each. */
export async function row(
  count: number,
  rocks: number,
  extra: (zone: ZoneContext<unknown>) => void = () => {},
  zoneOptions: Record<string, unknown> = {},
) {
  const define = await defineZoneOf(ZONE_ENTRY_FILE);
  const Rocks = rocksLayout(rocks);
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
    options: (more: Streaming = {}): StreamOptions => ({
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
    options?: Streaming;
    ready?: (engine: GwenEngine) => Promise<unknown>;
  } = {},
) {
  const engine = await boot();
  await config.ready?.(engine);
  const world = await row(count, rocks, config.extra, config.zoneOptions);
  const useZones = await useZonesOf(ZONE_ENTRY_FILE);
  let streamer: Streamer | undefined;
  const World = defineScene("World", () => {
    config.before?.(world);
    streamer = useZones(world.zones, world.options(config.options));
  });
  const Away = defineScene("Away", () => {});
  await startScenes(engine, manifestOf(World, Away), "World");
  const errors: GwenErrorPayload[] = [];
  engine.errors.on((event) => void errors.push(event));
  const started = streamer ?? expect.fail("the World scene did not run");
  /** The streamer of the scene as it runs now: a scene entered again builds a new one. */
  const current = (): Streamer => streamer ?? expect.fail("the World scene did not run");
  return { engine, world, streamer: started, current, errors };
}
