/** @file A hot swapped scene factory reads in `self.params` the params of the entry it replaces. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneFactory, SceneOptions } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "../scene/support/scene-nav-harness.js";

afterEach(stopEngines);

/** An engine in `SelfHotMenu`, with `scene` registered beside it. */
async function inMenu(scene: SceneFactory) {
  const engine = await boot();
  const menu = defineScene("SelfHotMenu", () => {});
  await startScenes(engine, manifestOf(menu, scene), "SelfHotMenu");
  return navigatorOf(engine);
}

/** One save of the scene `name`: its factory records `self.params`. */
function save(name: string, seen: unknown[], options?: SceneOptions): SceneFactory {
  return defineScene(name, (self) => void seen.push(self.params), options);
}

describe.runIf(__GWEN_DEV__)("self.params on a hot swap", () => {
  it("a base hot swap reads the entry params", async () => {
    const seen: unknown[] = [];
    const params = { index: 4 };
    const old = save("SelfHotBase", seen);
    const scenes = await inMenu(old);
    await scenes.replace("SelfHotBase", params);

    const report = await hotReplaceScene(old, save("SelfHotBase", seen));

    expect(report).toMatchObject({ status: "applied", count: 1 });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(params);
  });

  it("an overlay hot swap reads the entry params", async () => {
    const seen: unknown[] = [];
    const params = { index: 5 };
    const old = save("SelfHotPause", seen, { overlay: "modal" });
    const scenes = await inMenu(old);
    await scenes.push("SelfHotPause", params);

    const report = await hotReplaceScene(old, save("SelfHotPause", seen, { overlay: "modal" }));

    expect(report).toMatchObject({ status: "applied", count: 1 });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(params);
  });
});
