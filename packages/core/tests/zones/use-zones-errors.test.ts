/**
 * `useZones` refuses wrong options, a repeated zone, an unknown name and a call outside a scene,
 * each with its code and its message. A refused call leaves nothing behind.
 */
import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { GwenScope } from "../../src/context/scope.js";
import { defineScene } from "../../src/scene-entry.js";
import { ZONE_ENTRY_FILE, useZonesOf } from "./zone-support.js";
import { boot, frames, manifestOf, row, stopEngines } from "./zone-world.js";
import type { StreamOptions } from "./zone-world.js";

afterEach(stopEngines);

/** What `run` throws, as `[code, message]`, or `null` when it returns. */
function failureOf(run: () => unknown): [string, string] | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof GwenError) return [error.code, error.message];
    return ["not a GwenError", String(error)];
  }
}

/** A failure with this code whose message holds `text` (the error adds a `[useZones()]` prefix and a link). */
function failing(code: string, text: string): [string, unknown] {
  return [code, expect.stringContaining(text)];
}

const SHAPE =
  "useZones needs loadDistance >= 0, unloadDistance >= loadDistance and maxLoading >= 1.";

describe("useZones errors", () => {
  it("wrong use throws the zone codes with their messages", async () => {
    const engine = await boot();
    const useZones = await useZonesOf(ZONE_ENTRY_FILE);
    const world = await row(2, 1);
    const [first, second] = world.zones;
    if (first === undefined || second === undefined) throw new Error("two zones expected");
    const a = first.zoneName;
    const b = second.zoneName;
    // The `focus` of every refused call: it must never run.
    const refused = { calls: 0 };
    const refusedFocus = () => {
      refused.calls += 1;
      return world.focus;
    };
    const wrong = (more: Omit<StreamOptions, "focus">) => () =>
      useZones(world.zones, { focus: refusedFocus, ...more });
    const failures: Record<string, [string, string] | null> = {};
    const hooksBefore: number[] = [];
    const hooksAfter: number[] = [];
    let accepted: unknown;
    const World = defineScene("World", () => {
      const scene = GwenScope.current();
      const cases: Record<string, () => unknown> = {
        nan: wrong({ loadDistance: Number.NaN }),
        negative: wrong({ loadDistance: -1 }),
        noLoading: wrong({ loadDistance: 20, maxLoading: 0 }),
        inverted: wrong({ loadDistance: 20, unloadDistance: 10 }),
        twice: () => useZones([first, first], world.options({ focus: refusedFocus })),
      };
      for (const [name, run] of Object.entries(cases)) {
        hooksBefore.push(scene?.hookCount ?? -1);
        failures[name] = failureOf(run);
        hooksAfter.push(scene?.hookCount ?? -2);
      }
      accepted = useZones(world.zones, world.options({ loadDistance: 20, unloadDistance: 20 }));
      const known = useZones(world.zones, world.options());
      failures["unknown"] = failureOf(() => known.status("nope"));
      failures["unknownEmpty"] = failureOf(() => useZones([], world.options()).status("nope"));
    });
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    await frames(engine, 3);

    expect(failures).toEqual({
      nan: failing("CORE:ZONE_OPTIONS", `${SHAPE} Received NaN, NaN, 1.`),
      negative: failing("CORE:ZONE_OPTIONS", `${SHAPE} Received -1, -1.5, 1.`),
      noLoading: failing("CORE:ZONE_OPTIONS", `${SHAPE} Received 20, 30, 0.`),
      inverted: failing("CORE:ZONE_OPTIONS", `${SHAPE} Received 20, 10, 1.`),
      twice: failing("CORE:ZONE_OPTIONS", `Zone "${a}" is listed twice in useZones.`),
      unknown: failing(
        "CORE:ZONE_UNKNOWN",
        `Zone "nope" is not in this useZones list. Known zones: ${a}, ${b}.`,
      ),
      unknownEmpty: failing(
        "CORE:ZONE_UNKNOWN",
        'Zone "nope" is not in this useZones list. Known zones: none.',
      ),
    });
    expect(hooksAfter).toEqual(hooksBefore);
    expect(typeof accepted).toBe("object"); // equal distances are accepted
    expect(refused.calls).toBe(0); // a refused call adds no handler: its focus never ran
    expect(world.focusCalls.count).toBeGreaterThan(0); // the accepted calls do stream
    // Outside a scene factory there is nothing to own the zones.
    expect(failureOf(() => useZones(world.zones, world.options()))).toEqual([
      "CORE:OUTSIDE_SCENE_CONTEXT",
      expect.stringContaining("useZones"),
    ]);
  });
});
