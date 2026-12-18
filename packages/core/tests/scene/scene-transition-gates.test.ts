/** @file Where the transition gates run: between two scenes only, and what a failing one does. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
  watchGates,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

async function start(main: string, ...scenes: SceneFactory[]) {
  const engine = await boot();
  const gates = watchGates(engine);
  await startScenes(engine, manifestOf(...scenes), main);
  return { engine, navigator: navigatorOf(engine), gates };
}

describe("the transition gates", () => {
  it("gates run only between two scenes", async () => {
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    const { navigator, gates } = await start("A", ...plainScenes("A", "B"), Pause);
    const first = [...gates];

    await navigator.replace("B");
    const afterReplace = [...gates];
    await navigator.push("Pause");
    await navigator.back();

    const between = ["leave A>B", "enter A>B"];
    expect({ first, afterReplace, last: gates }).toEqual({
      first: [],
      afterReplace: between,
      last: between,
    });
  });

  it("a rejecting enter hook keeps B in place", async () => {
    const entered: string[] = [];
    const scene = (name: string) =>
      defineScene(name, () => {
        onEnter(() => void entered.push(name));
      });
    const { engine, navigator } = await start("A", scene("A"), scene("B"));
    const failure = new Error("fade-in failed");
    engine.hooks.hook("scene:transition:enter", () => {
      throw failure;
    });
    const listeners = engine.getStats().hookListeners;

    const thrown = await rejectionOf(navigator.replace("B"));

    expect({
      thrown,
      current: navigator.current,
      history: navigator.history,
      entered,
      listeners: engine.getStats().hookListeners - listeners,
    }).toEqual({
      thrown: failure,
      current: "B",
      history: ["B"],
      entered: ["A", "B"],
      listeners: 0,
    });
  });
});
