/** @file A hot swapped system ends with its scene, and a destroyed one does not come back. */

import type { GwenSceneNavigator } from "@gwenjs/schema";
import { afterEach, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { hotReplaceSystem } from "../../src/hmr-entry.js";
import { onCleanup } from "../../src/hooks/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, useScenes, useSystem, type SystemHandle } from "../../src/scene-entry.js";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

const heard = new Map<string, number>();
const cleaned: string[] = [];

/** One save of the system `Wind`. */
const windAt = (version: string) =>
  defineSystem("Wind", (who: string) => {
    onUpdate(() => void heard.set(who + version, (heard.get(who + version) ?? 0) + 1));
    onCleanup(() => void cleaned.push(who + version));
  });

/** A scene that uses `Wind` twice. */
async function openWinds() {
  cleaned.length = 0;
  const engine = await createEngine();
  engines.push(engine);
  await engine.startExternal();
  const Wind = windAt(":v1");
  const handles: SystemHandle[] = [];
  let scenes: GwenSceneNavigator | undefined;
  await startScenes(
    engine,
    (registry) => {
      registry.register(
        defineScene("Meadow", () => {
          scenes = useScenes();
          handles.push(useSystem(Wind("a")), useSystem(Wind("b")));
        }),
      );
      registry.register(defineScene("Empty", () => {}));
    },
    "Meadow",
  );
  /** Who hears the next 3 updates. */
  const hear = async () => {
    heard.clear();
    for (let i = 0; i < 3; i += 1) await engine.advance(1 / 60);
    return Object.fromEntries(heard);
  };
  return { Wind, handles, hear, leave: async () => void (await scenes?.replace("Empty")) };
}

it.runIf(__GWEN_DEV__)("two swaps, then leave", async () => {
  const { Wind, hear, leave } = await openWinds();
  const second = windAt(":v2");
  await hotReplaceSystem(Wind, second);
  await hotReplaceSystem(second, windAt(":v3"));
  expect(await hear()).toEqual({ "a:v3": 3, "b:v3": 3 });
  cleaned.length = 0;

  await leave();

  expect({ hears: await hear(), cleaned: [...cleaned].sort() }).toEqual({
    hears: {},
    cleaned: ["a:v3", "b:v3"],
  });
});

it.runIf(__GWEN_DEV__)("destroyed, then swapped", async () => {
  const { Wind, handles, hear } = await openWinds();
  handles[1]?.destroy();

  const report = await hotReplaceSystem(Wind, windAt(":v2"));

  expect({ report: report.status, hears: await hear(), cleaned }).toEqual({
    report: "applied",
    hears: { "a:v2": 3 },
    cleaned: ["b:v1", "a:v1"],
  });
});
