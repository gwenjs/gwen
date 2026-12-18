/**
 * `useZones` streams the zones of a scene by distance: one load per frame, hysteresis, nothing
 * before the scene is entered, one streamer per engine. Real engines, the public API only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { ZONE_ENTRY_FILE, useZonesOf } from "./zone-support.js";
import {
  boot,
  entities,
  frames,
  gate,
  manifestOf,
  navigatorOf,
  row,
  stopEngines,
  streamerOf,
  uid,
  worldScene,
} from "./zone-world.js";
import type { Streamer } from "./zone-world.js";

afterEach(stopEngines);

/** A macrotask. */
const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("useZones streaming", () => {
  it("loaded sets follow the focus along five zones", async () => {
    const engine = await boot();
    const world = await row(5, 4);
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out);
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    const zones = streamerOf(out);
    const base = entities(engine);
    const at = async (x: number) => {
      world.focus.x = x;
      await frames(engine, 8);
      return {
        loaded: zones.loaded.map((name) => world.indexOf(name)),
        extra: entities(engine) - base,
      };
    };
    const steps = [
      await at(50), // inside zone 0; zone 1 starts at 100: 50 away
      await at(85), // 15 from zone 1: it loads
      await at(150), // 50 from zone 0: inside the unload distance (60), zone 0 stays
      await at(165), // 65 from zone 0: it unloads
      await at(450),
      await at(2000),
    ];
    expect(steps).toEqual([
      { loaded: [0], extra: 4 },
      { loaded: [0, 1], extra: 8 },
      { loaded: [0, 1], extra: 8 },
      { loaded: [1], extra: 4 },
      { loaded: [4], extra: 4 },
      { loaded: [], extra: 0 },
    ]);
    // `status` follows: far zones are unloaded, the loaded one is active (no `load` involved).
    world.focus.x = 450;
    await frames(engine, 2);
    expect(world.names.map((name) => zones.status(name))).toEqual([
      "unloaded",
      "unloaded",
      "unloaded",
      "unloaded",
      "active",
    ]);
  });

  it("empty list, loadDistance 0 and twelve zones in range", async () => {
    const engine = await boot();
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const empty = await row(0, 0);
    const edge = await row(1, 1);
    const many = await row(12, 1);
    const out: { none?: Streamer; edge?: Streamer; many?: Streamer } = {};
    const World = defineScene("World", () => {
      out.none = useZones(empty.zones, empty.options({ loadDistance: 0 }));
      out.edge = useZones(edge.zones, edge.options({ loadDistance: 0, unloadDistance: 0 }));
      out.many = useZones(many.zones, many.options({ loadDistance: 5000, unloadDistance: 6000 }));
    });
    await edge.install(engine);
    await many.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    edge.focus.x = 100.5; // max + 0.5: outside
    const lengths: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      await frames(engine, 1);
      lengths.push(out.many?.loaded.length ?? -1);
    }
    const outside = out.edge?.loaded.length;
    edge.focus.x = 100; // on the edge: distance 0
    await frames(engine, 3);
    expect({
      none: out.none?.loaded,
      lengths,
      rocks: many.rocks(engine),
      outside,
      onEdge: out.edge?.loaded.length,
    }).toEqual({
      none: [],
      lengths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      rocks: 12,
      outside: 0,
      onEdge: 1,
    });
  });

  it("focus is not called while onEnter is pending", async () => {
    const engine = await boot();
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const world = await row(1, 1);
    const out: { streamer?: Streamer } = {};
    const gates: ReturnType<typeof gate>[] = [];
    const Gated = defineScene("Gated", () => {
      const held = gate();
      gates.push(held);
      onEnter(() => held.promise);
      out.streamer = useZones(world.zones, world.options());
    });
    const Other = defineScene("Other", () => {});
    await world.install(engine);
    const starting = startScenes(engine, manifestOf(Gated, Other), "Gated");
    await tick();
    await frames(engine, 5);
    const pending = [
      world.focusCalls.count,
      streamerOf(out).loaded,
      streamerOf(out).status(world.names[0] ?? ""),
    ];
    gates[0]?.open();
    await starting;
    await frames(engine, 3);
    const opened = streamerOf(out).loaded.length;

    // A second entry holds the same way: the counters restart from the first entry.
    const navigator = navigatorOf(engine);
    await navigator.replace("Other");
    const calls = world.focusCalls.count;
    const entering = navigator.replace("Gated");
    await tick();
    await frames(engine, 5);
    const second = [world.focusCalls.count - calls, streamerOf(out).loaded];
    gates[1]?.open();
    await entering;
    await frames(engine, 3);
    expect({
      pending,
      opened: opened > 0,
      second,
      reopened: streamerOf(out).loaded.length > 0,
    }).toEqual({
      pending: [0, [], "unloaded"],
      opened: true,
      second: [0, []],
      reopened: true,
    });
  });

  it("two engines stream their own zones", async () => {
    const a = await boot();
    const b = await boot();
    const world = await row(3, 2);
    // The same zone definitions on two engines, each with its own focus.
    const focusA = { x: 50, y: 50 };
    const focusB = { x: 250, y: 50 };
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const outA: { streamer?: Streamer } = {};
    const outB: { streamer?: Streamer } = {};
    const WorldA = defineScene("WorldA", () => {
      outA.streamer = useZones(world.zones, world.options({ focus: () => focusA }));
    });
    const WorldB = defineScene("WorldB", () => {
      outB.streamer = useZones(world.zones, world.options({ focus: () => focusB }));
    });
    const Away = defineScene(uid("Away"), () => {});
    await world.install(a);
    await world.install(b);
    await startScenes(a, manifestOf(WorldA, Away), "WorldA");
    await startScenes(b, manifestOf(WorldB), "WorldB");
    await frames(a, 4);
    await frames(b, 4);
    const together = [
      streamerOf(outA).loaded.map((name) => world.indexOf(name)),
      streamerOf(outB).loaded.map((name) => world.indexOf(name)),
    ];
    await navigatorOf(a).replace(Away.sceneName);
    await frames(a, 2);
    await frames(b, 2);
    expect({
      together,
      afterA: streamerOf(outA).loaded,
      afterB: streamerOf(outB).loaded.map((name) => world.indexOf(name)),
      entitiesA: entities(a),
      entitiesB: entities(b),
    }).toEqual({ together: [[0], [2]], afterA: [], afterB: [2], entitiesA: 0, entitiesB: 2 });
  });

  it("options and callbacks of later tickets are ignored", async () => {
    const engine = await boot();
    const calls = { load: 0, state: 0, update: 0, unload: 0 };
    const world = await row(
      1,
      1,
      (_index, zone) => {
        zone.onUpdate(() => void (calls.update += 1));
        zone.onUnload(() => void (calls.unload += 1));
      },
      () => ({
        distance: () => Infinity,
        state: () => void (calls.state += 1),
        keepState: false,
        load: () => void (calls.load += 1),
      }),
    );
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out);
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    await frames(engine, 4);
    const loaded = streamerOf(out).loaded.length; // `distance: Infinity` changed nothing: box distance 0
    world.focus.x = 5000;
    await frames(engine, 4);
    expect({ loaded, after: streamerOf(out).loaded, calls }).toEqual({
      loaded: 1,
      after: [],
      calls: { load: 0, state: 0, update: 0, unload: 0 },
    });
  });
});
