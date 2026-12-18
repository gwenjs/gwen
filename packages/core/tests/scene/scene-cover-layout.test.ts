/**
 * @file A chunked layout started by a system of a scene is frozen under a modal overlay and
 * released when the scene is left, whether `useLayout` ran in the system factory or in its
 * first `onUpdate`. Real engines, real WASM.
 */

import { afterEach, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useLayout,
} from "../../src/actor/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { boot, frames, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** Where the system of `Level` loads the layout. */
type LoadSite = "factory" | "first onUpdate";

/** A booted engine on `Level`, with its first frame run; `count` reads the rocks alive. */
async function startLevel(site: LoadSite): Promise<{
  engine: GwenEngine;
  navigator: ReturnType<typeof navigatorOf>;
  count: () => number;
}> {
  const engine = await boot();
  const Rock = defineActor(definePrefab([]), () => ({}));
  await engine.use(Rock._plugin);
  const Rocks = defineLayout(() => ({
    a: placeActor(Rock),
    b: placeActor(Rock),
    c: placeActor(Rock),
    d: placeActor(Rock),
    e: placeActor(Rock),
  }));
  const Loader = defineSystem("CoverLayoutLoader", () => {
    if (site === "factory") void useLayout(Rocks, { chunkSize: 1 }).load();
    let started = false;
    onUpdate(() => {
      if (site !== "first onUpdate" || started) return;
      started = true;
      void useLayout(Rocks, { chunkSize: 1 }).load();
    });
  });
  const Level = defineScene("Level", () => {
    useSystem(Loader());
  });
  const Level2 = defineScene("Level2", () => {});
  const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
  await startScenes(engine, manifestOf(Level, Level2, Pause), "Level");
  await frames(engine, 1);
  return {
    engine,
    navigator: navigatorOf(engine),
    count: () => engine.run(() => useActor(Rock).count()),
  };
}

it("scene cover layout a layout loaded in the system factory is frozen under a modal overlay and goes on after back", async () => {
  const { engine, navigator, count } = await startLevel("factory");
  const before = count();
  await navigator.push("Pause");
  await frames(engine, 4);
  const under = count();
  await navigator.back();
  await frames(engine, 6);

  expect({ before, under, after: count() }).toEqual({ before: 1, under: 1, after: 5 });
});

it("scene cover layout a layout loaded in the first onUpdate is frozen under a modal overlay and goes on after back", async () => {
  const { engine, navigator, count } = await startLevel("first onUpdate");
  const before = count();
  await navigator.push("Pause");
  await frames(engine, 4);
  const under = count();
  await navigator.back();
  await frames(engine, 6);

  expect({ before, under, after: count() }).toEqual({ before: 0, under: 0, after: 5 });
});

it("scene replace layout a layout loaded in the system factory is released when replace leaves the scene", async () => {
  const { engine, navigator, count } = await startLevel("factory");
  const mid = count();
  await navigator.replace("Level2");
  await frames(engine, 8);

  expect({ mid, after: count() }).toEqual({ mid: 1, after: 0 });
});

it("scene replace layout a layout loaded in the first onUpdate is released when replace leaves the scene", async () => {
  const { engine, navigator, count } = await startLevel("first onUpdate");
  const mid = count();
  await navigator.replace("Level2");
  await frames(engine, 8);

  expect({ mid, after: count() }).toEqual({ mid: 0, after: 0 });
});
