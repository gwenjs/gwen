/** @file A navigation asked during a transition waits for its end. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** Advance `count` frames; a macrotask passes after each, so the move runs on between two frames. */
async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await engine.advance(0.1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

describe("a navigation during a transition", () => {
  it("a second navigation waits", async () => {
    const log: string[] = [];
    const fade = gate();
    const entering = (name: string) =>
      defineScene(name, () => {
        onEnter(() => void log.push(`${name} entered`));
      });
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(...plainScenes("A"), entering("B"), entering("Menu")),
      "A",
    );
    engine.hooks.hook("scene:transition:leave", async ({ to }) => {
      if (to !== "B") return;
      log.push("transition starts");
      await fade.promise;
      log.push("transition ends");
    });
    const navigator = navigatorOf(engine);

    const first = navigator.replace("B");
    await frames(engine, 3);
    const second = navigator.replace("Menu");
    await frames(engine, 3);
    const during = [...log];
    fade.open();
    const results = await Promise.all([first, second]);

    expect({ during, log, results }).toEqual({
      during: ["transition starts"],
      log: ["transition starts", "transition ends", "B entered", "Menu entered"],
      results: [
        { ok: true, scene: "B", from: "A" },
        { ok: true, scene: "Menu", from: "B" },
      ],
    });
  });
});
