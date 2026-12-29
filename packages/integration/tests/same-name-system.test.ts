/**
 * @file A scene ends all its systems, also one whose name is already in use: in the scene below,
 * or twice in one scene. Real engine, real scenes.
 */

import { createRealEngine, startScenes, type RealEngineHandle } from "@gwenjs/core/testing";
import type { GwenSceneNavigator, GwenSceneOptions } from "@gwenjs/schema";
import { afterEach, expect, it } from "vitest";
import { onCleanup, useHook } from "#gwen/core";
import { defineScene, useScenes, useSystem } from "#gwen/scene";
import { defineSystem, onUpdate } from "#gwen/system";

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

interface Log {
  /** Updates that each system heard since the last read. */
  readonly heard: Map<string, number>;
  /** `engine:stop` calls, cleanups and the teardown of the game plugin, in order. */
  readonly ended: string[];
}

/** One definition for every scene, as a game does. */
const Wind = defineSystem("Wind", (who: string, { heard, ended }: Log) => {
  onUpdate(() => void heard.set(who, (heard.get(who) ?? 0) + 1));
  useHook("engine:stop", () => void ended.push(`stop ${who}`));
  onCleanup(() => void ended.push(`clean ${who}`));
});

interface Asked {
  readonly meadow?: GwenSceneOptions;
  readonly cave?: GwenSceneOptions;
  /** Systems in each scene. */
  readonly winds?: number;
}

/** A game on its scene `Meadow`, with the scenes `Cave` and `Empty`. */
async function openGame({ meadow = {}, cave = {}, winds = 1 }: Asked) {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 16,
    scenes: true,
    physicsHz: 60,
  });
  opened.push(handle);
  const { engine } = handle;
  const log: Log = { heard: new Map(), ended: [] };
  let scenes: GwenSceneNavigator | undefined;
  // Installed before any system: its teardown is the last one of a stop.
  await engine.use({
    name: "Game",
    setup() {},
    teardown: () => void log.ended.push("teardown Game"),
  });
  const scene = (title: string, options: GwenSceneOptions) =>
    defineScene(
      title,
      () => {
        scenes = useScenes();
        for (let i = 0; i < winds; i += 1) useSystem(Wind(`${title}${i || ""}`, log));
      },
      options,
    );
  await startScenes(
    engine,
    (registry) => {
      registry.register(scene("Meadow", meadow));
      registry.register(scene("Cave", cave));
      registry.register(defineScene("Empty", () => {}));
    },
    "Meadow",
  );
  await engine.startExternal();
  if (scenes === undefined) throw new Error("no scene");
  return {
    engine,
    nav: scenes,
    ended: log.ended,
    cleaned: () => log.ended.filter((line) => line.startsWith("clean ")).sort(),
    /** Who hears the next 3 updates. */
    hear: async () => {
      log.heard.clear();
      for (let i = 0; i < 3; i += 1) await engine.advance(1 / 60);
      return Object.fromEntries(log.heard);
    },
  };
}

it("kept scene: its system ends", async () => {
  const { nav, cleaned, hear } = await openGame({ meadow: { keepAlive: true } });
  await nav.push("Cave");
  expect(await hear()).toEqual({ Cave: 3 });
  await nav.back();
  expect({ hears: await hear(), cleaned: cleaned() }).toEqual({
    hears: { Meadow: 3 },
    cleaned: ["clean Cave"],
  });
});

it("modal overlay: its system ends", async () => {
  const { nav, cleaned, hear } = await openGame({ cave: { overlay: "modal" } });
  await nav.push("Cave");
  expect(await hear()).toEqual({ Cave: 3 });
  await nav.back();
  expect({ hears: await hear(), cleaned: cleaned() }).toEqual({
    hears: { Meadow: 3 },
    cleaned: ["clean Cave"],
  });
});

it("used twice: both end", async () => {
  const { nav, cleaned, hear } = await openGame({ winds: 2 });
  await nav.replace("Cave");
  expect(await hear()).toEqual({ Cave: 3, Cave1: 3 });
  await nav.replace("Empty");
  expect({ hears: await hear(), cleaned: cleaned() }).toEqual({
    hears: {},
    cleaned: ["clean Cave", "clean Cave1", "clean Meadow", "clean Meadow1"],
  });
});

it("10 visits leave no copy", async () => {
  const { nav, cleaned, hear } = await openGame({ meadow: { keepAlive: true } });
  for (let visit = 0; visit < 10; visit += 1) {
    await nav.push("Cave");
    await nav.back();
  }
  expect({ hears: await hear(), cleaned: cleaned().length }).toEqual({
    hears: { Meadow: 3 },
    cleaned: 10,
  });
});

it("stop ends each system once", async () => {
  // `Meadow` sleeps below `Cave`; three of the four systems share a name already in use.
  const { engine, nav, ended } = await openGame({ meadow: { keepAlive: true }, winds: 2 });
  await nav.push("Cave");
  // Installed after the systems: a stop tears it down before them.
  await engine.use({
    name: "Late",
    setup() {},
    teardown: () => void ended.push("teardown Late"),
  });
  await engine.stop();
  const stops = ended.filter((line) => line.startsWith("stop ")).sort();
  expect({ stops, ended: [...ended].sort() }).toEqual({
    stops: ["stop Cave", "stop Cave1"],
    ended: [
      "clean Cave",
      "clean Cave1",
      "clean Meadow",
      "clean Meadow1",
      "stop Cave",
      "stop Cave1",
      "teardown Game",
      "teardown Late",
    ],
  });
  expect(ended.indexOf("stop Cave1")).toBeLessThan(ended.indexOf("clean Cave1"));
  // Every system ended while the game plugins still stood.
  expect(ended.at(-1)).toBe("teardown Game");
  // The one installed `Wind` still ends with its own teardown, in install order.
  expect(ended.indexOf("teardown Late")).toBeLessThan(ended.indexOf("clean Meadow"));
});
