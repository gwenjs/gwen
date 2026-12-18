/** `useZones` streams by distance: one load per frame, hysteresis, nothing before the scene is entered. */
import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { ZONE_ENTRY_FILE, useZonesOf } from "./zone-support.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);
const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("useZones streaming", () => {
  it("loaded sets follow the focus along five zones", async () => {
    const { engine, world, streamer } = await w.launch(5, 4);
    const base = w.entities(engine);
    const at = async (x: number) => {
      world.focus.x = x;
      await w.frames(engine, 8);
      return `${streamer.loaded.join()}:${w.entities(engine) - base}:${streamer.status("Z4")}`;
    };
    const seen: string[] = []; // at 150: 50 from zone 0, inside the unload distance
    for (const x of [50, 85, 150, 165, 450, 2000]) seen.push(await at(x));
    const [far, near] = ["unloaded", "active"]; // the status of zone 4, which is far until step 5
    expect(seen.join(" ")).toBe(
      `Z0:4:${far} Z0,Z1:8:${far} Z0,Z1:8:${far} Z1:4:${far} Z4:4:${near} :0:${far}`,
    );
  });

  it("twelve zones load one at a time", async () => {
    const engine = await w.boot();
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const [empty, edge, many] = [await w.row(0, 0), await w.row(1, 1), await w.row(12, 1)];
    const out: Record<string, w.Streamer> = {};
    const World = defineScene("World", () => {
      out.none = useZones(empty.zones, empty.options({ loadDistance: 0 }));
      out.edge = useZones(edge.zones, edge.options({ loadDistance: 0, unloadDistance: 0 }));
      out.many = useZones(many.zones, many.options({ loadDistance: 5000, unloadDistance: 6000 }));
    });
    await startScenes(engine, w.manifestOf(World), "World");
    edge.focus.x = 100.5; // max + 0.5: outside
    const lengths: number[] = [];
    for (let i = 0; i < 24; i += 1) {
      await w.frames(engine, 1);
      lengths.push(out.many?.loaded.length ?? -1);
    }
    const outside = out.edge?.loaded.length;
    const rocks = w.entities(engine);
    edge.focus.x = 100; // on the edge: distance 0
    await w.frames(engine, 3);
    const seen = [out.none?.loaded.length, lengths.join(), rocks, outside];
    seen.push(out.edge?.loaded.length);
    expect(seen.join(" ")).toBe("0 1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12 12 0 1");
  });

  it("focus is not called while onEnter is pending", async () => {
    const engine = await w.boot();
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const world = await w.row(1, 1);
    const gates: ReturnType<typeof w.gate>[] = [];
    let streamer: w.Streamer | undefined;
    const Gated = defineScene("Gated", () => {
      gates.push(w.gate());
      onEnter(() => gates.at(-1)?.promise);
      streamer = useZones(world.zones, world.options());
    });
    const other = defineScene("Other", () => {});
    const hold = async (entering: Promise<unknown>) => {
      await tick();
      const calls = world.focusCalls.count;
      await w.frames(engine, 5);
      const held = `${world.focusCalls.count - calls}/${streamer?.loaded.length}/${streamer?.status("Z0")}`;
      gates.at(-1)?.open();
      await entering;
      await w.frames(engine, 3);
      return `${held}>${streamer?.loaded.length}`;
    };
    const first = await hold(startScenes(engine, w.manifestOf(Gated, other), "Gated"));
    await w.navigatorOf(engine).replace("Other");
    const second = await hold(w.navigatorOf(engine).replace("Gated"));
    expect([first, second].join(" ")).toBe("0/0/unloaded>1 0/0/unloaded>1");
  });

  it("two engines stream their own zones", async () => {
    const [a, b] = [await w.boot(), await w.boot()];
    const world = await w.row(3, 2);
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const out: Record<string, w.Streamer> = {};
    const scene = (key: string, x: number) =>
      defineScene(key, () => {
        out[key] = useZones(world.zones, world.options({ focus: () => ({ x, y: 50 }) }));
      });
    const away = defineScene("Away", () => {});
    await startScenes(a, w.manifestOf(scene("A", 50), away), "A");
    await startScenes(b, w.manifestOf(scene("B", 250)), "B");
    await w.frames(a, 4);
    await w.frames(b, 4);
    const together = `${out.A?.loaded.join()}/${out.B?.loaded.join()}`;
    await w.navigatorOf(a).replace("Away");
    await w.frames(a, 2);
    await w.frames(b, 2);
    const left = `${out.A?.loaded.join()}/${out.B?.loaded.join()}/${w.entities(a)}/${w.entities(b)}`;
    expect([together, left].join(" ")).toBe("Z0/Z2 /Z2/0/2");
  });

  it("an infinite custom distance keeps every callback of the zone from running", async () => {
    const calls = { load: 0, state: 0, update: 0, unload: 0 };
    const { engine, world, streamer } = await w.launch(1, 1, {
      extra: (zone) => {
        zone.onUpdate(() => void (calls.update += 1));
        zone.onUnload(() => void (calls.unload += 1));
      },
      zoneOptions: {
        distance: () => Infinity,
        state: () => void (calls.state += 1),
        keepState: false,
        load: () => void (calls.load += 1),
      },
    });
    await w.frames(engine, 4);
    const loaded = streamer.loaded.join(); // `distance: Infinity` is far, though the focus is in the box
    world.focus.x = 5000;
    await w.frames(engine, 4);
    expect([loaded, streamer.loaded.length, ...Object.values(calls)].join()).toBe(",0,0,0,0,0");
  });
});
