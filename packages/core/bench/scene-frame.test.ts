/**
 * Gate of the frame cost of a scene: the same 4000 frames with and without `startScenes`.
 * It lives in `bench/`, so the unit suite never runs it. Run it in prod:
 *   pnpm --filter @gwenjs/core exec vitest run --config bench/scene-frame.config.ts --project prod
 * The two timing cases are skipped in dev. The floor case only reports its ratio. The other cases hold no timing and run in both projects.
 */
import { afterEach, describe, expect, test } from "vitest";

import {
  FLOOR_SHAPE,
  FRAMES,
  GATE_ROUNDS,
  MAX,
  measureRounds,
  OLD_ROUTER,
  SHAPE,
} from "./scene-frame-support.js";
import type { FrameEngine } from "./scene-frame-support.js";

const timing = test.skipIf(__GWEN_DEV__);
const opened: FrameEngine[] = [];

afterEach(async () => {
  for (const engine of opened.splice(0)) {
    if (engine.state !== "stopped") await engine.stop();
  }
});

describe("scene frame", () => {
  test("scene and no-scene cases run 4000 x 120 onUpdate calls", async () => {
    const measure = await measureRounds(SHAPE, 1);
    expect(FRAMES).toBe(4000);
    expect(SHAPE.systems + SHAPE.actors).toBe(120);
    const round = measure.rounds[0];
    expect(round?.scene.calls).toBe(4000 * 120);
    expect(round?.plain.calls).toBe(4000 * 120);
  });

  timing(
    "floor scene of zero systems runs no onUpdate and reports its ratio",
    async () => {
      const measure = await measureRounds(FLOOR_SHAPE, GATE_ROUNDS);
      for (const round of measure.rounds) {
        expect(round.scene.calls).toBe(0);
        expect(round.plain.calls).toBe(0);
      }
      expect(Number.isFinite(measure.median)).toBe(true);
      expect(measure.median).toBeGreaterThan(0);
      process.stdout.write(
        `SCENE_FRAME_FLOOR_RATIO ${measure.median.toFixed(4)} (old router ${OLD_ROUTER.floor.ratio})\n`,
      );
    },
    120_000,
  );

  timing(
    "scene frame ratio stays under MAX",
    async () => {
      const measure = await measureRounds(SHAPE, GATE_ROUNDS);
      expect(measure.rounds.length).toBeGreaterThanOrEqual(5);
      expect(measure.median).toBeLessThanOrEqual(MAX);
    },
    120_000,
  );

  test("MAX carries its measure", () => {
    expect(OLD_ROUTER.commit).toBe("309151e7d");
    expect(OLD_ROUTER.runs).toBeGreaterThanOrEqual(5);
    expect(GATE_ROUNDS).toBeGreaterThanOrEqual(5);
    expect(MAX).toBeCloseTo(OLD_ROUTER.scene.ratio + OLD_ROUTER.scene.band, 4);
    expect(OLD_ROUTER.floor.ratio).toBeGreaterThan(0);
  });

  test("a throwing round rejects and stops its engines", async () => {
    await expect(measureRounds(SHAPE, 1, { engines: opened, enterThrows: true })).rejects.toThrow(
      "round boom",
    );
    expect(opened.length).toBeGreaterThan(0);
    expect(opened.map((engine) => engine.state)).toEqual(opened.map(() => "stopped"));
  });
});
