/**
 * Helpers of the zone pause tests: zones driven by flags (near or far, a counted `load`), and a
 * started scene that streams them next to a plain, a covering and a kept-world companion.
 */
import { expect } from "vitest";
import * as actor from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import type { UseZones } from "./zone-support.js";
import { ZONE_ENTRY_FILE, defineZoneOf, useZonesOf } from "./zone-support.js";
import * as w from "./zone-world.js";

export type Zones = Parameters<UseZones>[0];
export type SceneOptions = NonNullable<Parameters<typeof defineScene>[2]>;
export type Gate = ReturnType<typeof w.gate>;

/** One zone of a flag world: `rocks` spawned by a layout, a `load` that waits on `gate`. */
export interface Spec {
  readonly name: string;
  readonly rocks: number;
  readonly gate?: Gate;
  /** No `load` at all: the setup runs on the tick that picks the zone. */
  readonly bare?: boolean;
  /** Runs in the setup of the zone. */
  readonly extra?: () => void;
}

/** Zones near the focus when their flag is true, far when it is false, with counters per name. */
export async function flags(specs: readonly Spec[]) {
  const define = await defineZoneOf(ZONE_ENTRY_FILE);
  const near: Record<string, boolean> = {};
  const loads: Record<string, number> = {};
  const setups: Record<string, number> = {};
  const unloads: Record<string, number> = {};
  const ticks: Record<string, number> = {};
  const zones: Zones = specs.map((spec) => {
    near[spec.name] = true;
    loads[spec.name] = 0;
    setups[spec.name] = 0;
    unloads[spec.name] = 0;
    ticks[spec.name] = 0;
    const Rocks = w.rocksLayout(spec.rocks);
    return define(spec.name, {
      area: { x: 0, y: 0, width: 1, height: 1 },
      distance: () => (near[spec.name] === true ? 0 : 1000),
      ...(spec.bare === true
        ? {}
        : {
            load: () => {
              loads[spec.name] = (loads[spec.name] ?? 0) + 1;
              return spec.gate?.promise;
            },
          }),
      state: () => ({ visits: 0 }),
      setup(zone) {
        w.visits(zone.state);
        setups[spec.name] = (setups[spec.name] ?? 0) + 1;
        zone.onUnload(() => void (unloads[spec.name] = (unloads[spec.name] ?? 0) + 1));
        zone.onUpdate(() => void (ticks[spec.name] = (ticks[spec.name] ?? 0) + 1));
        if (spec.rocks > 0) actor.useLayout(Rocks);
        spec.extra?.();
      },
    });
  });
  return { zones, near, loads, setups, unloads, ticks, names: specs.map((spec) => spec.name) };
}

/** A started `World` scene that streams `zones`, with `Away`, `Dungeon` and a modal `Pause`. */
export async function start(config: {
  readonly zones: Zones;
  readonly stream: Parameters<UseZones>[1];
  readonly scene?: SceneOptions;
  readonly engine?: GwenEngine;
}) {
  const engine = config.engine ?? (await w.boot());
  const useZones = await useZonesOf(ZONE_ENTRY_FILE);
  let streamer: ReturnType<UseZones> | undefined;
  const World = defineScene(
    "World",
    () => void (streamer = useZones(config.zones, config.stream)),
    config.scene,
  );
  const scenes = [
    World,
    defineScene("Away", () => {}),
    defineScene("Dungeon", () => {}),
    defineScene("Pause", () => {}, { overlay: "modal" }),
  ];
  const events: string[] = [];
  engine.hooks.hook("zone:status", (event) => void events.push(`${event.zone}:${event.status}`));
  await startScenes(engine, w.manifestOf(...scenes), "World");
  const current = (): ReturnType<UseZones> =>
    streamer ?? expect.fail("the World scene did not run");
  return { engine, navigator: w.navigatorOf(engine), current, events };
}

/** The status of each named zone, as `a,b,c`. */
export const statuses = (streamer: ReturnType<UseZones>, names: readonly string[]): string =>
  names.map((name) => streamer.status(name)).join();
