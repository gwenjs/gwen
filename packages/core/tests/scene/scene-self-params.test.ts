/** @file A scene factory reads `self.params`, the object its `onEnter` gets, on a real engine. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter, onPreload, redirect } from "../../src/scene-entry.js";
import type { SceneFactory, SceneOptions, SceneSelf } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** A scene whose factory records `self.params`. */
function recording(name: string, seen: unknown[], options?: SceneOptions): SceneFactory {
  return defineScene(name, (self) => void seen.push(self.params), options);
}

/** An engine in `SelfMenu`, with `scenes` registered beside it. */
async function inMenu(...scenes: SceneFactory[]) {
  const engine = await boot();
  const menu = defineScene("SelfMenu", () => {});
  await startScenes(engine, manifestOf(menu, ...scenes), "SelfMenu");
  return navigatorOf(engine);
}

describe("self.params in a scene factory", () => {
  it("replace and push hand the factory the params", async () => {
    const seen: unknown[] = [];
    const stored: unknown[] = [];
    // A factory of length 0 is stored as given: it is called with no argument, its default holds.
    const fallback: SceneSelf = { onEnter, params: undefined };
    const replaced = { index: 1 };
    const pushed = { index: 2 };
    const scenes = await inMenu(
      recording("SelfLevel", seen),
      recording("SelfShop", seen),
      defineScene("SelfFallback", (self = fallback) => void stored.push(self)),
    );

    await scenes.replace("SelfLevel", replaced);
    await scenes.push("SelfShop", pushed);
    await scenes.replace("SelfFallback", { index: 3 });

    expect(stored[0]).toBe(fallback);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(replaced);
    expect(seen[1]).toBe(pushed);
  });

  it("an overlay factory reads its params", async () => {
    const seen: unknown[] = [];
    const paused = { reason: "pause" };
    const shown = { reason: "hud" };
    const scenes = await inMenu(
      recording("SelfPause", seen, { overlay: "modal" }),
      recording("SelfHud", seen, { overlay: "passthrough" }),
    );

    await scenes.push("SelfPause", paused);
    await scenes.push("SelfHud", shown);

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(paused);
    expect(seen[1]).toBe(shown);
  });

  it("a redirect hands over its params", async () => {
    const seen: unknown[] = [];
    const redirected = { from: "gate" };
    const scenes = await inMenu(
      defineScene("SelfGate", () => {}, { canEnter: () => redirect("SelfVault", redirected) }),
      recording("SelfVault", seen),
    );

    await scenes.replace("SelfGate", { from: "menu" });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(redirected);
  });

  it("back reads the history entry params", async () => {
    const seen: unknown[] = [];
    const cave = { area: "cave" };
    const forest = { area: "forest" };
    const scenes = await inMenu(recording("SelfLevel", seen));
    await scenes.replace("SelfLevel", cave);
    await scenes.push("SelfLevel", forest);

    await scenes.back();

    expect(seen).toHaveLength(3);
    expect(seen[1]).toBe(forest);
    expect(seen[2]).toBe(cave);
  });

  it("a rollback reads its own params", async () => {
    const seen: unknown[] = [];
    const own = { area: "cave" };
    const failed = { area: "trap" };
    const failure = new Error("trapped");
    const scenes = await inMenu(
      recording("SelfLevel", seen),
      defineScene("SelfTrap", (self) => {
        seen.push(self.params);
        onEnter(() => {
          throw failure;
        });
      }),
    );
    await scenes.replace("SelfLevel", own);

    const rejected = await rejectionOf(scenes.replace("SelfTrap", failed));

    expect(rejected).toBe(failure);
    expect(seen).toHaveLength(3);
    expect(seen[1]).toBe(failed);
    expect(seen[2]).toBe(own);
  });

  it("no params gives undefined self.params", async () => {
    const selves: object[] = [];
    const scene = (name: string) => defineScene(name, (self) => void selves.push(self));
    const engine = await boot();
    await startScenes(engine, manifestOf(scene("SelfFirst"), scene("SelfSecond")), "SelfFirst");

    await navigatorOf(engine).replace("SelfSecond");

    expect(selves).toHaveLength(2);
    expect(selves[0]).toHaveProperty("params", undefined);
    expect(selves[1]).toHaveProperty("params", undefined);
  });

  it("two engines keep their own params", async () => {
    const read: { built: unknown; later: unknown; entered: unknown }[] = [];
    const bothBuilt = gate();
    let builds = 0;
    const shared = defineScene("SelfShared", (self) => {
      const built = self.params;
      if (++builds === 2) bothBuilt.open();
      // No engine enters before both built the scene.
      onPreload(() => bothBuilt.promise);
      onEnter((params) => void read.push({ built, later: self.params, entered: params }));
    });
    const first = { player: 1 };
    const second = { player: 2 };
    const one = await inMenu(shared);
    const two = await inMenu(shared);

    await Promise.all([one.replace("SelfShared", first), two.replace("SelfShared", second)]);

    expect(read.map(({ entered }) => entered)).toEqual(expect.arrayContaining([first, second]));
    for (const { built, later, entered } of read) {
      expect(built).toBe(entered);
      expect(later).toBe(entered);
    }
  });
});
