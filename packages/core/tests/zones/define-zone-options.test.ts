import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { ZONE_ENTRY_FILE, defineZoneOf } from "./zone-support.js";
import type { DefineZone } from "./zone-support.js";

type Options = Parameters<DefineZone>[1];

const AREA = { x: 0, y: 0, width: 100, height: 50 };
const VALID: Options = { area: AREA, setup: () => {} };

/** What `defineZone(name, options)` throws, or `undefined` when it returns. */
function thrownBy(define: DefineZone, name: string, options: Options): unknown {
  try {
    define(name, options);
    return undefined;
  } catch (error) {
    return error;
  }
}

/** The options a game could write wrongly: `JSON.parse` stands for data that no type checked. */
function untyped(json: string): Options {
  return JSON.parse(json);
}

/** The options of `VALID` with one area field replaced. */
function withArea(patch: Partial<typeof AREA>): Options {
  return { ...VALID, area: { ...AREA, ...patch } };
}

describe("defineZone options", () => {
  it("wrong options throw CORE:ZONE_OPTIONS naming the zone and the field", async () => {
    const define = await defineZoneOf(ZONE_ENTRY_FILE);
    const cases: ReadonlyArray<{ name: string; options: Options; shown: string; field: string }> = [
      { name: "", options: VALID, shown: 'Zone ""', field: "name" },
      { name: JSON.parse("42"), options: VALID, shown: "Zone", field: "name" },
      { name: JSON.parse("null"), options: VALID, shown: "Zone", field: "name" },
      { name: "Forest", options: untyped("{}"), shown: 'Zone "Forest"', field: "area" },
      {
        name: "Forest",
        options: withArea({ x: Number.NaN }),
        shown: 'Zone "Forest"',
        field: "area.x",
      },
      {
        name: "Forest",
        options: withArea({ y: Infinity }),
        shown: 'Zone "Forest"',
        field: "area.y",
      },
      {
        name: "Forest",
        options: withArea({ width: -1 }),
        shown: 'Zone "Forest"',
        field: "area.width",
      },
      {
        name: "Forest",
        options: withArea({ width: Number.NaN }),
        shown: 'Zone "Forest"',
        field: "area.width",
      },
      {
        name: "Forest",
        options: withArea({ height: -1 }),
        shown: 'Zone "Forest"',
        field: "area.height",
      },
      {
        name: "Forest",
        options: withArea({ height: Infinity }),
        shown: 'Zone "Forest"',
        field: "area.height",
      },
      {
        name: "Swamp",
        options: untyped('{"area":{"x":0,"y":0,"width":1,"height":1}}'),
        shown: 'Zone "Swamp"',
        field: "setup",
      },
    ];
    for (const { name, options, shown, field } of cases) {
      const error = thrownBy(define, name, options);
      expect([name, error instanceof GwenError]).toEqual([name, true]);
      if (!(error instanceof GwenError)) return;
      expect([name, error.code]).toEqual([name, "CORE:ZONE_OPTIONS"]);
      expect([name, error.message.includes(shown)]).toEqual([name, true]);
      expect([name, error.message.includes(field)]).toEqual([name, true]);
    }
  });

  it("zero size and a repeated name are accepted", async () => {
    const define = await defineZoneOf(ZONE_ENTRY_FILE);
    const flat: Options = { area: { x: -5, y: 7, width: 0, height: 0 }, setup: () => {} };
    expect(define("Flat", flat).options).toBe(flat);
    const first = define("Twin", VALID);
    const second = define("Twin", VALID);
    expect([first.zoneName, second.zoneName]).toEqual(["Twin", "Twin"]);
    expect(first).not.toBe(second);
  });
});
