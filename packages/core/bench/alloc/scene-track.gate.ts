import { expect, test } from "vitest";

import { startScenes } from "../../src/bootstrap";
import { createEngine } from "../../src/node";
import { defineScene, useSystem } from "../../src/scene-entry";
import { defineSystem, onUpdate } from "../../src/system/index";
import { measureAllocations } from "./measure";

/** Handlers one awake scene registers through the real scene path. Large enough that per-start costs vanish. */
const HANDLERS = 400;
const REPEATS = 9;

/**
 * Highest accepted heap bytes per handler registered by a scene that is the only one awake.
 * A handler carries no scene switch then: the frame slot already makes the scene current.
 *
 * Measured on Node 22, minimum of GC-free starts: about 1320 B per handler with no switch,
 * about 1415 B per handler when the switch is installed whatever the awake count (one wrapper
 * closure and one `plain` reference per handler). The limit sits between the two.
 * Lower it from measured runs only.
 */
const MAX_BYTES_PER_HANDLER = 1370;

test("a handler of the only awake scene carries no scene switch", async () => {
  const Many = defineSystem("SceneTrackMany", () => {
    for (let i = 0; i < HANDLERS; i++) onUpdate(() => {});
  });
  const Level = defineScene("Level", () => {
    useSystem(Many());
  });
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const engine = await createEngine({ maxEntities: 64 });
    try {
      await engine.startExternal();
      const report = await measureAllocations(
        async () => {
          await startScenes(engine, (registry) => registry.register(Level), "Level");
        },
        { warmup: 0, ops: HANDLERS },
      );
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    } finally {
      await engine.stop();
    }
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  const best = Math.min(...samples);
  expect(best, `a scene start measured ${String(best)} bytes per handler`).toBeLessThanOrEqual(
    MAX_BYTES_PER_HANDLER,
  );
}, 300_000);
