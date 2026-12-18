/** @file A `replace` that clears the history destroys a sleeping scene; five sleepers release the oldest. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("keepAlive cap", () => {
  it("clearHistory replace destroys the sleeping town and a fifth sleeper releases the oldest", async () => {
    const engine = await boot();
    const cleanups: Record<string, number> = {};
    const factories: Record<string, number> = {};
    const fresh: boolean[] = [];
    const count = (table: Record<string, number>, name: string): void => {
      table[name] = (table[name] ?? 0) + 1;
    };
    const keepAlive = (name: string) =>
      defineScene(
        name,
        () => {
          count(factories, name);
          onCleanup(() => count(cleanups, name));
          if (name === "Room0") onEnter((_params, info) => void fresh.push(info?.fresh === true));
        },
        { keepAlive: true },
      );
    const rooms = ["Room0", "Room1", "Room2", "Room3", "Room4", "Room5"];
    await startScenes(
      engine,
      manifestOf(keepAlive("Town"), ...rooms.map(keepAlive), ...plainScenes("House", "Title")),
      "Town",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("House");
    await navigator.replace("Title", undefined, { clearHistory: true });
    const destroyed = {
      townCleanups: cleanups["Town"],
      kept: navigator.kept,
      history: navigator.history,
    };
    for (const room of rooms) await navigator.push(room);
    const capped = {
      kept: navigator.kept,
      room0Cleanups: cleanups["Room0"],
      historyLength: navigator.history.length,
    };
    fresh.length = 0;
    for (let step = 0; step < 5; step++) await navigator.back();

    expect({ destroyed, capped, fresh, room0Factories: factories["Room0"] }).toEqual({
      destroyed: { townCleanups: 1, kept: 0, history: ["Title"] },
      capped: { kept: 4, room0Cleanups: 1, historyLength: 7 },
      fresh: [true],
      room0Factories: 2,
    });
  });
});
