/** Zone unload: `onUnload` sees the zone full, `onUpdate` stops, a failure is coded, nothing leaks. */
import { afterEach, describe, expect, it } from "vitest";
import * as actor from "../../src/actor/index.js";
import { GwenScope } from "../../src/context/scope.js";
import type { ZoneContext } from "../../src/zone-entry.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

/** Listeners a zone holds while it is loaded, in the fixture of the 20 trips (measured on the base). */
const HELD_LISTENERS = 1;
const UNLOAD_BOOM = 'CORE:ZONE_UNLOAD_FAILED|error|zone:Z0|[GWEN] zone "Z0": boom';

describe("zone unload", () => {
  it("onUnload sees the zone full", async () => {
    const seen: number[] = [];
    const probe = { count: () => -1 };
    const { engine, world } = await w.launch(2, 3, {
      extra: (zone) => zone.onUnload(() => void seen.push(probe.count())),
    });
    probe.count = () => w.entities(engine);
    await w.visit(engine, world, 100, 8); // both zones are at distance 0
    const loaded = w.entities(engine);
    await w.visit(engine, world, 5000, 3);
    expect([loaded, seen.join(), w.entities(engine)]).toEqual([6, "6,3", 0]);
  });

  it("onUnload before the layout sees the zone full by distance and by scene exit", async () => {
    const seen: number[] = [];
    const probe = { count: () => -1 };
    const Rocks = w.rocksLayout(2);
    const { engine, world } = await w.launch(1, 0, {
      zoneOptions: {
        setup(zone: ZoneContext<unknown>) {
          zone.onUnload(() => void seen.push(probe.count())); // registered before the layout
          actor.useLayout(Rocks);
        },
      },
    });
    probe.count = () => w.entities(engine);
    await w.visit(engine, world, 50);
    await w.visit(engine, world, 5000);
    await w.visit(engine, world, 50);
    await w.navigatorOf(engine).replace("Away");
    await w.frames(engine, 2);
    expect([seen.join(), w.entities(engine)]).toEqual(["2,2", 0]);
  });

  it("twenty trips leave entities and listeners where they started", async () => {
    const seen: number[] = [];
    const probe = { count: () => -1 };
    const Rocks = w.rocksLayout(24);
    const { engine, world } = await w.launch(1, 0, {
      zoneOptions: {
        setup(zone: ZoneContext<unknown>) {
          GwenScope.current()?.hook("engine:before-update", () => {}); // a listener of the zone scope
          zone.onUnload(() => void seen.push(probe.count()));
          actor.useLayout(Rocks);
        },
      },
    });
    probe.count = () => w.entities(engine);
    const listeners = () => engine.getStats().hookListeners;
    const start = listeners();
    const trips: string[] = [];
    for (let trip = 0; trip < 20; trip += 1) {
      await w.visit(engine, world, 50);
      const full = `${w.entities(engine)} +${listeners() - start}`;
      await w.visit(engine, world, 5000);
      trips.push(`${full} > ${w.entities(engine)} +${listeners() - start}`);
    }
    expect(trips).toEqual(Array(20).fill(`24 +${HELD_LISTENERS} > 0 +0`));
    expect(seen).toEqual(Array(20).fill(24));
  });

  it("onUpdate ticks only while the zone is loaded", async () => {
    const ticks = { count: 0 };
    const { engine, world } = await w.launch(1, 1, {
      extra: (zone) => zone.onUpdate(() => void (ticks.count += 1)),
    });
    const perFrame = async (): Promise<string> => {
      const row: number[] = [];
      for (let frame = 0; frame < 3; frame += 1) {
        const before = ticks.count;
        await w.frames(engine, 1);
        row.push(ticks.count - before);
      }
      return row.join("");
    };
    await w.visit(engine, world, 50);
    const loaded = await perFrame();
    await w.visit(engine, world, 5000);
    const unloaded = await perFrame();
    await w.visit(engine, world, 50);
    const reloaded = await perFrame();
    expect([loaded, unloaded, reloaded]).toEqual(["111", "000", "111"]);
  });

  it("a throwing onUnload is coded and the next one still runs", async () => {
    const order: string[] = [];
    const { engine, world, streamer, errors } = await w.launch(1, 2, {
      extra: (zone) => {
        zone.onUnload(() => {
          order.push("first");
          throw new Error("boom");
        });
        zone.onUnload(() => void order.push("second"));
      },
      zoneOptions: { state: () => ({ visits: 0 }) },
    });
    await w.visit(engine, world, 50);
    await w.visit(engine, world, 5000);
    const coded = errors.map((e) => [e.code, e.level, e.source, e.message].join("|"));
    expect([
      order.join(),
      coded,
      w.entities(engine),
      streamer.status("Z0"),
      w.stateOf(streamer, "Z0"),
    ]).toEqual(["first,second", [UNLOAD_BOOM], 0, "unloaded", { visits: 0 }]);
  });

  it("a throwing onUnload on scene exit is coded", async () => {
    const order: string[] = [];
    const { engine, world, errors } = await w.launch(1, 2, {
      extra: (zone) => {
        zone.onUnload(() => {
          order.push("first");
          throw new Error("boom");
        });
        zone.onUnload(() => void order.push("second"));
      },
    });
    await w.visit(engine, world, 50);
    const left = await w.rejectionOf(w.navigatorOf(engine).replace("Away"));
    await w.frames(engine, 2);
    const coded = errors.map((e) => [e.code, e.level, e.source, e.message].join("|"));
    expect(left).toMatchObject({ ok: true, scene: "Away" }); // the change completed, no raw error
    expect([order.join(), coded, w.entities(engine)]).toEqual(["first,second", [UNLOAD_BOOM], 0]);
  });
});
