/** @file `kind` of `scene:preload`: what the loading scene will be. Real engines through `startScenes` and the navigator. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../src/bootstrap.js";
import { defineScene, onPreload } from "../src/scene-entry.js";
import type { SceneFactory } from "../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./scene/support/scene-nav-harness.js";

afterEach(stopEngines);

/** Start `main` and record each `scene:preload` as `[to, kind]`, the first one included. */
async function start(main: string, ...scenes: SceneFactory[]) {
  const engine = await boot();
  const seen: [string, string][] = [];
  engine.hooks.hook("scene:preload", (event) => void seen.push([event.to, event.kind]));
  await startScenes(engine, manifestOf(...scenes), main);
  return { engine, navigator: navigatorOf(engine), seen };
}

const Hud = defineScene("Hud", () => {}, { overlay: "passthrough" });
const Toast = defineScene("Toast", () => {}, { overlay: "passthrough" });
const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
const Confirm = defineScene("Confirm", () => {}, { overlay: "modal" });

describe("the kind of scene:preload", () => {
  it("a base scene loads as scene", async () => {
    const { navigator, seen } = await start("Menu", ...plainScenes("Menu", "Level", "Shop"));

    await navigator.replace("Level");
    await navigator.push("Shop");
    await navigator.back();
    await navigator.replace("Level");

    expect(seen).toEqual([
      ["Menu", "scene"],
      ["Level", "scene"],
      ["Shop", "scene"],
      ["Level", "scene"],
      ["Level", "scene"],
    ]);
  });

  it("an overlay loads as its kind", async () => {
    const { navigator, seen } = await start(
      "Menu",
      ...plainScenes("Menu"),
      Hud,
      Toast,
      Pause,
      Confirm,
    );
    seen.splice(0);

    await navigator.push("Pause"); // over the scene
    await navigator.push("Confirm"); // modal over an overlay
    await navigator.push("Toast"); // passthrough over an overlay
    await navigator.close("Toast");
    await navigator.close("Confirm");
    await navigator.close("Pause");
    await navigator.push("Hud"); // over the scene
    await navigator.push("Pause"); // modal over a passthrough

    expect(seen).toEqual([
      ["Pause", "modal"],
      ["Confirm", "modal"],
      ["Toast", "passthrough"],
      ["Hud", "passthrough"],
      ["Pause", "modal"],
    ]);
  });

  it("the callbacks read the listener kind", async () => {
    const option: [string, string][] = [];
    const hook: [string, string][] = [];
    const loading = (name: string, overlay?: "modal" | "passthrough"): SceneFactory =>
      defineScene(name, () => void onPreload((event) => void hook.push([event.to, event.kind])), {
        ...(overlay === undefined ? {} : { overlay }),
        preload: (event) => void option.push([event.to, event.kind]),
      });
    const { navigator, seen } = await start(
      "Menu",
      loading("Menu"),
      loading("Map", "passthrough"),
      loading("Bag", "modal"),
    );

    await navigator.push("Map");
    await navigator.push("Bag");

    const expected = [
      ["Menu", "scene"],
      ["Map", "passthrough"],
      ["Bag", "modal"],
    ];
    expect({ listener: seen, option, hook }).toEqual({
      listener: expected,
      option: expected,
      hook: expected,
    });
  });

  it("the preload kind is the stack kind", async () => {
    const { engine, navigator, seen } = await start("Menu", ...plainScenes("Menu"), Hud, Pause);
    let stack: [string, string][] = [];
    engine.hooks.hook("scene:stack", (_names, entries) => {
      stack = entries.map((entry) => [entry.name, entry.kind]);
    });

    await navigator.push("Hud");
    await navigator.push("Pause");

    const expected = [
      ["Menu", "scene"],
      ["Hud", "passthrough"],
      ["Pause", "modal"],
    ];
    expect({ preload: seen, stack }).toEqual({ preload: expected, stack: expected });
  });

  it("a level then a pause reads scene then modal", async () => {
    const { navigator, seen } = await start("Menu", ...plainScenes("Menu", "Level"), Pause);
    seen.splice(0);

    await navigator.replace("Level");
    await navigator.push("Pause");

    expect(seen).toEqual([
      ["Level", "scene"],
      ["Pause", "modal"],
    ]);
  });
});
