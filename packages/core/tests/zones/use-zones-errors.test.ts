import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { GwenScope } from "../../src/context/scope.js";
import { ZONE_ENTRY_FILE, useZonesOf } from "./zone-support.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

/** What `run` throws as `code message`, or `none` when it returns. The error adds a prefix and a link. */
function failureOf(run: () => unknown): string {
  try {
    run();
    return "none";
  } catch (error) {
    return error instanceof GwenError ? `${error.code} ${error.message}` : String(error);
  }
}

const SHAPE =
  "useZones needs loadDistance >= 0, unloadDistance >= loadDistance and maxLoading >= 1.";

describe("useZones errors", () => {
  it("wrong use throws the zone codes with their messages", async () => {
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const refused = { calls: 0 }; // the `focus` of every refused call: it must never run
    const refusedFocus = () => ({ x: (refused.calls += 1), y: 0 });
    const failures: Record<string, string> = {};
    let hooksMoved = 0;
    const { engine, world } = await w.launch(2, 1, {
      before: (world) => {
        const scene = GwenScope.current();
        const wrong = (more: Omit<w.StreamOptions, "focus">) => () =>
          useZones(world.zones, { focus: refusedFocus, ...more });
        const one = world.zones.slice(0, 1);
        const cases: Record<string, () => unknown> = {
          nan: wrong({ loadDistance: Number.NaN }),
          negative: wrong({ loadDistance: -1 }),
          noLoading: wrong({ loadDistance: 20, maxLoading: 0 }),
          inverted: wrong({ loadDistance: 20, unloadDistance: 10 }),
          twice: () => useZones([...one, ...one], { focus: refusedFocus, loadDistance: 1 }),
          unknown: () =>
            useZones(world.zones, world.options({ unloadDistance: 20 })).status("nope"),
          empty: () => useZones([], world.options()).status("nope"),
        };
        for (const [name, run] of Object.entries(cases)) {
          const before = scene?.hookCount;
          failures[name] = failureOf(run);
          const accepted = name === "unknown" || name === "empty"; // they build a streamer
          if (!accepted && scene?.hookCount !== before) hooksMoved += 1;
        }
      },
    });
    await w.frames(engine, 3);
    const [opt, unk] = [
      "CORE:ZONE_OPTIONS [useZones()] ",
      'CORE:ZONE_UNKNOWN [useZones()] Zone "nope" is not in this useZones list. Known zones: ',
    ];
    const expected: Record<string, string> = {
      nan: `${opt}${SHAPE} Received NaN, NaN, 1.`,
      negative: `${opt}${SHAPE} Received -1, -1.5, 1.`,
      noLoading: `${opt}${SHAPE} Received 20, 30, 0.`,
      inverted: `${opt}${SHAPE} Received 20, 10, 1.`,
      twice: `${opt}Zone "Z0" is listed twice in useZones.`,
      unknown: `${unk}Z0, Z1.`,
      empty: `${unk}none.`,
    };
    for (const [name, text] of Object.entries(expected)) {
      expect([name, failures[name]]).toEqual([name, expect.stringContaining(text)]);
    }
    expect([hooksMoved, refused.calls]).toEqual([0, 0]); // a refused call adds no handler
    expect(world.focusCalls.count).toBeGreaterThan(0); // the accepted calls stream
    const outside = failureOf(() => useZones(world.zones, world.options()));
    expect(outside).toMatch(/OUTSIDE_SCENE_CONTEXT.*useZones/s);
  });

  it("useZones refuses a bad chunkSize", async () => {
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const failures: string[] = [];
    await w.launch(1, 1, {
      before: (world) => {
        for (const chunkSize of [0, -1, 1.5]) {
          const focus = () => ({ x: 0, y: 0 });
          failures.push(
            failureOf(() => useZones(world.zones, { focus, loadDistance: 20, ...{ chunkSize } })),
          );
        }
      },
    });
    const text = "useZones chunkSize must be a positive integer, received";
    expect(failures).toEqual(
      [0, -1, 1.5].map((n) =>
        expect.stringContaining(`CORE:ZONE_OPTIONS [useZones()] ${text} ${n}.`),
      ),
    );
  });
});
