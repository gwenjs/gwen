/** @file A timer made in `onEnter` ends with the entry: it does not stack over entries. Real engine. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { useTimer } from "../../src/system/index.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("keepAlive timer", () => {
  it("an onEnter timer does not stack over four entries", async () => {
    const engine = await boot();
    let fired = 0;
    let factories = 0;
    const fresh: boolean[] = [];
    const Town = defineScene(
      "Town",
      () => {
        factories++;
        onEnter((_params, info) => {
          fresh.push(info?.fresh === true);
          useTimer(0.05, () => void fired++, { repeat: true });
        });
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    const steps = async (count: number): Promise<void> => {
      for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
    };

    let asleepFires = 0;
    for (let move = 0; move < 3; move++) {
      await steps(3);
      await navigator.push("House");
      const before = fired;
      await steps(3);
      asleepFires += fired - before;
      await navigator.back();
    }
    const before = fired;
    await steps(30);

    // 0.05 s at 1/60 fires every 3rd step: 10 in 30 steps, as one plain entry does. Stacked ones fire more.
    expect({ asleepFires, afterLastWake: fired - before, factories, fresh }).toEqual({
      asleepFires: 0,
      afterLastWake: 10,
      factories: 1,
      fresh: [true, false, false, false],
    });
  });
});
