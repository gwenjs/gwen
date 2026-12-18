/**
 * Shared by the `useZones` tests: a row of zones with rocks, a movable focus, a scene that streams
 * them. Real engines, the public API only (`defineZone`, `useZones`, `defineScene`, `startScenes`).
 */

import type { GwenZoneFocus } from "@gwenjs/schema";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useLayout,
} from "../../src/actor/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import type { ZoneContext, ZoneDefinition } from "../../src/zone-entry.js";
import { ZONE_ENTRY_FILE, defineZoneOf, useZonesOf } from "./zone-support.js";
import type { UseZones } from "./zone-support.js";

export {
  boot,
  frames,
  gate,
  manifestOf,
  navigatorOf,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";

let serial = 0;
/** A name no other definition of this worker uses. */
export function uid(prefix: string): string {
  serial += 1;
  return `${prefix}Zu${serial}`;
}

/** Alive entities of an engine. */
export function entities(engine: GwenEngine): number {
  return engine.getStats().entityCount;
}

export type Streamer = ReturnType<UseZones>;
export type StreamOptions = Parameters<UseZones>[1];

export interface Row {
  readonly zones: ZoneDefinition<unknown>[];
  readonly names: string[];
  /** The point the zones stream around. Change `x` between frames. */
  readonly focus: { x: number; y: number };
  /** How many times the `focus` function of `streamed` ran. */
  readonly focusCalls: { count: number };
  /** The `focus` option: counts its calls. */
  focusFn(): GwenZoneFocus;
  /** Rocks alive in `engine`. */
  rocks(engine: GwenEngine): number;
  /** Install the rock actor on `engine`: a zone layout spawns it. Call before the scene starts. */
  install(engine: GwenEngine): Promise<void>;
  /** `useZones` options of this row: distances 20 / 60 unless `extra` says otherwise. */
  options(extra?: Partial<StreamOptions>): StreamOptions;
  /** Index of a zone name in this row. */
  indexOf(name: string): number;
}

/**
 * `count` zones side by side, each 100 wide: zone i covers x in [i*100, i*100+100]. Each builds a
 * layout of `rocksPerZone` rocks. `extra` adds to the setup, `options` to the zone options.
 */
export async function row(
  count: number,
  rocksPerZone: number,
  extra: (index: number, zone: ZoneContext<unknown>) => void = () => {},
  options: (index: number) => Record<string, unknown> = () => ({}),
): Promise<Row> {
  const define = await defineZoneOf(ZONE_ENTRY_FILE);
  const Rock = defineActor(definePrefab([]), () => ({}));
  const Rocks = defineLayout(() => {
    const refs: Record<string, ReturnType<typeof placeActor>> = {};
    for (let i = 0; i < rocksPerZone; i += 1) refs[`r${i}`] = placeActor(Rock);
    return refs;
  });
  const zones: ZoneDefinition<unknown>[] = [];
  for (let i = 0; i < count; i += 1) {
    zones.push(
      define(uid(`Z${i}`), {
        area: { x: i * 100, y: 0, width: 100, height: 100 },
        setup(zone) {
          if (rocksPerZone > 0) useLayout(Rocks);
          extra(i, zone);
        },
        ...options(i),
      }),
    );
  }
  const names = zones.map((zone) => zone.zoneName);
  const focus = { x: 50, y: 50 };
  const focusCalls = { count: 0 };
  const focusFn = (): GwenZoneFocus => {
    focusCalls.count += 1;
    return focus;
  };
  return {
    zones,
    names,
    focus,
    focusCalls,
    focusFn,
    rocks: (engine) => engine.run(() => useActor(Rock).count()),
    install: (engine) => engine.use(Rock._plugin),
    options: (more = {}) => ({ focus: focusFn, loadDistance: 20, unloadDistance: 60, ...more }),
    indexOf: (name) => names.indexOf(name),
  };
}

/** A scene that streams `world.zones` and hands the streamer to `out`. `before` runs first. */
export async function worldScene(
  name: string,
  world: Row,
  out: { streamer?: Streamer },
  more: Partial<StreamOptions> = {},
  before: () => void = () => {},
): Promise<SceneFactory> {
  const useZones = await useZonesOf(ZONE_ENTRY_FILE);
  return defineScene(name, () => {
    before();
    out.streamer = useZones(world.zones, world.options(more));
  });
}

/** The streamer a scene handed out. A missing one fails here, on an assertion. */
export function streamerOf(out: { streamer?: Streamer }): Streamer {
  if (out.streamer === undefined) throw new Error("the world scene did not run");
  return out.streamer;
}
