/** The scene of `bench/zones.bench.ts` measures idle zones: none loads, and the engine stops. */
import { describe, expect, it } from "vitest";
import { measureZonesIdle } from "../../bench/fixtures/zones-idle-scene.js";

describe("zones idle bench scene", () => {
  it("far zones never load in the idle scene, for 0, 100 and 1000 zones", async () => {
    const seen: string[] = [];
    for (const count of [0, 100, 1000]) {
      const run = await measureZonesIdle(count);
      try {
        const loaded = run.statuses.filter((status) => status !== "unloaded").length;
        seen.push(`${count}:${run.statuses.length}:${loaded}:${run.events}`);
      } finally {
        if (run.engine.state !== "stopped") await run.engine.stop();
      }
    }
    expect(seen).toEqual(["0:0:0:0", "100:100:0:0", "1000:1000:0:0"]);
  });

  it("the engine is stopped once the idle run returns", async () => {
    const run = await measureZonesIdle(100);
    try {
      expect(run.engine.state).toBe("stopped");
    } finally {
      if (run.engine.state !== "stopped") await run.engine.stop();
    }
  });
});
