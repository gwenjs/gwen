/** @file The engine around an async `onPreload`: none is current while it waits. */

import { afterEach, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { GwenContextError } from "../../src/engine/context.js";
import { useEngine } from "../../src/engine/engine-local.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter, onPreload } from "../../src/scene-entry.js";
import { boot, gate, manifestOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** The name of the current engine among `named`, `none` when no engine is current. */
function currentAmong(named: Readonly<Record<string, GwenEngine>>): string {
  let engine: GwenEngine;
  try {
    engine = useEngine();
  } catch (error) {
    if (error instanceof GwenContextError) return "none";
    throw error;
  }
  return Object.keys(named).find((name) => named[name] === engine) ?? "other";
}

it("no engine while onPreload waits, and it ends before onEnter", async () => {
  const engine = await boot();
  const order: string[] = [];
  const readByTimer = (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(() => {
        order.push(`timer reads ${currentAmong({ engine })}`);
        resolve();
      }, 0);
    });
  const Scene = defineScene("WaitingPreload", () => {
    onPreload(async () => {
      await readByTimer();
      await readByTimer();
      order.push("preload ends");
    });
    onEnter(() => {
      order.push("enter");
    });
  });

  await startScenes(engine, manifestOf(Scene), "WaitingPreload");

  expect(order).toEqual(["timer reads none", "timer reads none", "preload ends", "enter"]);
});

it("two engines started in one turn leave nothing current", async () => {
  const first = await boot();
  const second = await boot();
  const named = { first, second };
  const held = gate();
  const reads: string[] = [];
  const Scene = defineScene("TwoStarts", () => {
    const own = currentAmong(named);
    onPreload(async () => {
      reads.push(`${own} reads ${currentAmong(named)}`);
      await held.promise;
    });
  });

  const starts = Promise.all([
    startScenes(first, manifestOf(Scene), "TwoStarts"),
    startScenes(second, manifestOf(Scene), "TwoStarts"),
  ]);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  held.open();
  await starts;

  expect({ reads, after: currentAmong(named) }).toEqual({
    reads: ["first reads first", "second reads second"],
    after: "none",
  });
});
