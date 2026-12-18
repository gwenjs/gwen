/** Leaving a scene releases its zones first; `persist` keeps their states for the way back, per engine. */
import { afterEach, describe, expect, it } from "vitest";
import * as w from "./zone-world.js";
import { flags, start, statuses } from "./zone-pause-world.js";

afterEach(w.stopEngines);

const FOCUS = () => ({ x: 0, y: 0 });
/** The kept state of each named zone, as text. */
const states = (streamer: Parameters<typeof w.stateOf>[0], names: readonly string[]): string =>
  names.map((name) => JSON.stringify(w.stateOf(streamer, name))).join();

/** A started row of `count` zones whose setup counts a visit, streamed with or without `persist`. */
async function visited(count: number, persist: boolean) {
  const world = await w.row(count, 3, (zone) => void w.visits(zone.state), {
    state: () => ({ visits: 0 }),
  });
  const run = await start({
    zones: world.zones,
    stream: world.options({ loadDistance: 200, unloadDistance: 300, maxLoading: 2, persist }),
  });
  return { ...run, names: world.names };
}

describe("zone persist", () => {
  // Contract test: zone persist > persist keeps the states for the way back
  it("persist keeps the states for the way back", async () => {
    const seen: string[] = [];
    for (const persist of [true, false]) {
      const { engine, navigator, current, names } = await visited(2, persist);
      const base = w.entities(engine);
      await w.frames(engine, 8);
      const inWorld = w.entities(engine) - base;
      await navigator.replace("Away");
      await w.frames(engine, 3);
      const away = w.entities(engine) - base;
      const listeners = engine.getStats().hookListeners;
      await navigator.replace("World");
      await w.frames(engine, 8);
      const home = states(current(), names);
      await navigator.replace("Away");
      await w.frames(engine, 3);
      const drift = engine.getStats().hookListeners - listeners;
      seen.push(`${inWorld} ${away} ${home} ${drift}`);
    }
    expect(seen).toEqual(['6 0 {"visits":2},{"visits":2} 0', '6 0 {"visits":1},{"visits":1} 0']);
  });

  // Contract test: zone persist > persisted states belong to one engine
  it("persisted states belong to one engine", async () => {
    const visit = async (engine: Awaited<ReturnType<typeof visited>>) => {
      await w.frames(engine.engine, 6);
      return states(engine.current(), engine.names);
    };
    const back = async (run: Awaited<ReturnType<typeof visited>>) => {
      await run.navigator.replace("Away");
      await run.navigator.replace("World");
      return visit(run);
    };
    const a = await visited(1, true);
    const first = await visit(a);
    const second = await back(a); // A leaves and returns: its state was kept
    const b = await visited(1, true); // B runs the same scene and zone while A's state is kept
    const fresh = await visit(b);
    const third = await back(a); // B did not touch the state of A
    await a.engine.stop();
    const c = await visited(1, true); // started after A stopped
    const later = await visit(c);
    expect([first, second, fresh, third, later]).toEqual([
      '{"visits":1}',
      '{"visits":2}',
      '{"visits":1}',
      '{"visits":3}',
      '{"visits":1}',
    ]);
  });

  // Contract test: zone persist > exit mid-flight releases every zone, also under a hold and on stop
  it("exit mid-flight releases every zone, also under a hold and on stop", async () => {
    const left: string[] = [];
    for (const how of ["replace", "hold", "stop", "persist"]) {
      const gate = w.gate();
      const zones = await flags([
        { name: "A", rocks: 2, bare: true },
        { name: "B", rocks: 20, bare: true },
        { name: "C", rocks: 3, gate },
      ]);
      const stream = {
        focus: FOCUS,
        loadDistance: 20,
        unloadDistance: 60,
        maxLoading: 3,
        chunkSize: 2,
      };
      const { engine, navigator, current, events } = await start({
        zones: zones.zones,
        stream: { ...stream, persist: how === "persist" },
      });
      await w.frames(engine, 4);
      const streamer = current();
      const mid = statuses(streamer, zones.names);
      const release = how === "hold" ? engine.time.holdSimulation("game") : () => {};
      if (how === "stop") await engine.stop();
      else await navigator.replace("Away");
      gate.open(); // the late load ends after the exit
      await w.tick();
      if (how !== "stop") await w.frames(engine, 3);
      const entitiesAfter = how === "stop" ? 0 : w.entities(engine);
      const exit = [statuses(streamer, zones.names), entitiesAfter, events.join()].join(" ");
      release();
      if (how === "persist") {
        await navigator.replace("World"); // the state of the zone that was active is kept
        await w.frames(engine, 4);
      }
      left.push(`${how}: ${mid} > ${exit} ${how === "persist" ? states(current(), ["A"]) : ""}`);
    }
    const end =
      "unloaded,unloaded,unloaded 0 A:loading,A:spawning,B:loading,B:spawning,A:active,C:loading,A:unloaded,B:unloaded,C:unloaded";
    const mid = "active,spawning,loading";
    expect(left).toEqual([
      `replace: ${mid} > ${end} `,
      `hold: ${mid} > ${end} `,
      `stop: ${mid} > ${end} `,
      `persist: ${mid} > ${end} {"visits":2}`,
    ]);
  });
});
