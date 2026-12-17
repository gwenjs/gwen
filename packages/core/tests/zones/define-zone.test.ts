import { describe, expect, it } from "vitest";
import { defineZoneOf, loadModule } from "./zone-support.js";

const AREA = { x: 0, y: 0, width: 1024, height: 512 };

describe("defineZone entry", () => {
  it("defineZone from both entries returns the definition", async () => {
    const viaPackage = await loadModule("@gwenjs/core/zone");
    const viaAlias = await loadModule("#gwen/zone");
    // One function, whichever id reaches it.
    expect(typeof viaPackage["defineZone"]).toBe("function");
    expect(viaAlias["defineZone"]).toBe(viaPackage["defineZone"]);

    const define = await defineZoneOf("@gwenjs/core/zone");
    const options = { area: AREA, setup: () => {} };
    const definition = define("Forest", options);
    expect(definition.zoneName).toBe("Forest");
    expect(definition.options).toBe(options);
    expect(Object.keys(definition).sort()).toEqual(["options", "zoneName"]);
  });
});
