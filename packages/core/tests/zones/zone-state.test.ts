/** Zone state: kept across unloads, dropped with `keepState: false`, read by `stateOf`, scoped to a scene instance. */
import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import type { ZoneContext } from "../../src/zone-entry.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

/** What `run` throws as `code message`, or `none` when it returns. */
function failureOf(run: () => unknown): string {
  try {
    run();
    return "none";
  } catch (error) {
    return error instanceof GwenError ? `${error.code} ${error.message}` : String(error);
  }
}

describe("zone state", () => {
  it("zone state is kept across three visits", async () => {
    const reads: string[] = [];
    const extra = (zone: ZoneContext<unknown>) => {
      let loads = 0; // lives in this setup only: it restarts at each load
      loads += 1;
      reads.push(`[${w.visits(zone.state)},${loads}]`);
    };
    const kept = await w.launch(1, 1, { extra, zoneOptions: { state: () => ({ visits: 0 }) } });
    for (let trip = 0; trip < 3; trip += 1) {
      await w.visit(kept.engine, kept.world, 50);
      await w.visit(kept.engine, kept.world, 5000);
    }
    const bare: unknown[] = [];
    const none = await w.launch(1, 1, { extra: (zone) => void bare.push(zone.state) });
    await w.visit(none.engine, none.world, 50);
    expect([reads.join(" "), bare]).toEqual(["[1,1] [2,1] [3,1]", [undefined]]);
  });

  it("keepState false restarts from state() at each load", async () => {
    const reads: string[] = [];
    const calls = { state: 0 };
    const { engine, world, streamer } = await w.launch(1, 1, {
      extra: (zone) => void reads.push(`[${w.visits(zone.state)}]`),
      zoneOptions: {
        keepState: false,
        state: () => {
          calls.state += 1;
          return { visits: 0 };
        },
      },
    });
    for (let trip = 0; trip < 3; trip += 1) {
      await w.visit(engine, world, 50);
      await w.visit(engine, world, 5000);
    }
    expect([reads.join(" "), calls.state, w.stateOf(streamer, "Z0")]).toEqual([
      "[1] [1] [1]",
      3,
      undefined,
    ]);
  });

  it("stateOf returns the kept state, undefined, or throws for an unknown zone", async () => {
    const { engine, world, streamer } = await w.launch(2, 1, {
      extra: (zone) => void w.visits(zone.state),
      zoneOptions: { state: () => ({ visits: 0 }) },
    });
    const never = w.stateOf(streamer, "Z1"); // far away: it never loads
    await w.visit(engine, world, 50);
    const loaded = w.stateOf(streamer, "Z0");
    await w.visit(engine, world, 5000);
    const unloaded = w.stateOf(streamer, "Z0");
    const unknown = failureOf(() => w.stateOf(streamer, "nope"));
    expect([never, loaded, unloaded]).toEqual([undefined, { visits: 1 }, { visits: 1 }]);
    expect(unknown).toContain("CORE:ZONE_UNKNOWN");
    expect(unknown).toContain('Zone "nope" is not in this useZones list. Known zones: Z0, Z1.');
  });

  it("state dies with the scene instance and is not shared between engines", async () => {
    // Two engines run the same scene name with the same zone name.
    const config = {
      extra: (zone: ZoneContext<unknown>) => void w.visits(zone.state),
      zoneOptions: { state: () => ({ visits: 0 }) },
    };
    const first = await w.launch(1, 1, config);
    await w.visit(first.engine, first.world, 50);
    await w.visit(first.engine, first.world, 5000);
    await w.visit(first.engine, first.world, 50);
    const written = w.stateOf(first.current(), "Z0");
    const second = await w.launch(1, 1, config); // the first engine is still alive
    const beforeLoad = w.stateOf(second.current(), "Z0");
    await w.visit(second.engine, second.world, 50);
    const secondRead = w.stateOf(second.current(), "Z0");
    await w.navigatorOf(first.engine).replace("Away");
    await w.navigatorOf(first.engine).replace("World");
    const reentered = w.stateOf(first.current(), "Z0"); // before its first load
    await w.frames(first.engine, 4);
    const reloaded = w.stateOf(first.current(), "Z0");
    expect([written, beforeLoad, secondRead, reentered, reloaded]).toEqual([
      { visits: 2 },
      undefined,
      { visits: 1 },
      undefined,
      { visits: 1 },
    ]);
  });
});
