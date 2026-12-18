/** @file Dev: a request that waits 300 frames behind an open `onEnter` warns once. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  frames,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("a request behind a handler", () => {
  it.runIf(__GWEN_DEV__)("a request behind onEnter warns at 300 frames", async () => {
    const entries: GwenLogEntry[] = [];
    const engine = await boot({
      logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
    });
    const inEnter = gate();
    const forever = gate();
    const B = defineScene("B", () => {
      onEnter(async () => {
        inEnter.open();
        await forever.promise;
      });
    });
    await startScenes(engine, manifestOf(...plainScenes("A", "X"), B), "A");
    const navigator = navigatorOf(engine);
    const warned = (): string[] =>
      entries.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    void navigator.replace("B");
    await inEnter.promise;
    void navigator.replace("X");

    const counts: string[][] = [];
    for (const count of [299, 1, 300]) {
      await frames(engine, count);
      counts.push(warned());
    }
    forever.open();

    const text =
      '[scene] replace("X") has waited 300 frames behind an onEnter or onExit that has not ended. If that handler awaits this navigation, remove the await.';
    expect(counts).toEqual([[], [text], [text]]);
  });
});
