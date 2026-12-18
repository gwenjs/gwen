/** A custom `distance` replaces the box distance of a zone. */
import type { GwenZoneFocus } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

describe("zone distance", () => {
  it("custom distance replaces the box", async () => {
    // The box of Z0 is x in [0, 100]; this distance puts the zone at x = 1000. loadDistance 20, unloadDistance 60.
    const { engine, world, streamer } = await w.launch(1, 1, {
      zoneOptions: { distance: (focus: GwenZoneFocus) => Math.abs(focus.x - 1000) },
    });
    const seen: string[] = [];
    // 50 is inside the box; 1021 is 21 away; 1020 is exactly loadDistance; 1040 is between the two;
    // 1060 is exactly unloadDistance; 1061 is past it.
    for (const x of [50, 1021, 1020, 1040, 1060, 1061]) {
      await w.visit(engine, world, x);
      seen.push(streamer.status("Z0"));
    }
    expect(seen.join(" ")).toBe("unloaded unloaded active active active unloaded");
  });

  it("custom distance zero, negative and NaN", async () => {
    const distance = { value: Number.NaN };
    const { engine, world, streamer } = await w.launch(1, 1, {
      zoneOptions: { distance: () => distance.value },
    });
    const seen: string[] = [];
    // NaN is far: it unloads a loaded zone and never loads one. -1000 acts as 0.
    for (const value of [Number.NaN, 0, Number.NaN, -1000, Number.NaN]) {
      distance.value = value;
      await w.visit(engine, world, 50);
      seen.push(streamer.status("Z0"));
    }
    expect(seen.join(" ")).toBe("unloaded active unloaded active unloaded");
  });
});
