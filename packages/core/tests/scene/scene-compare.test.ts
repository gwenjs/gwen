/** @file Structural compare of a navigation request: params and options, through `scenes.replace`. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneNavigator, NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onExit } from "../../src/scene-entry.js";
import { boot, gate, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

type Call = (navigator: GwenSceneNavigator) => Promise<NavigationResult>;

/** Two calls in the same tick on a fresh engine: do they get the same promise? Both are settled. */
async function sharesPromise(first: Call, second: Call): Promise<boolean> {
  const engine = await boot();
  await startScenes(
    engine,
    manifestOf(
      defineScene("A", () => {}),
      defineScene("B", () => {}),
      defineScene("Level", () => {}),
    ),
    "A",
  );
  const navigator = navigatorOf(engine);
  const one = first(navigator);
  const two = second(navigator);
  await Promise.all([one, two]);
  return one === two;
}

describe("structural compare of a request", () => {
  it("equal params built twice share the promise", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const cases = {
      equal: await sharesPromise(
        (n) => n.replace("B", { n: 1 }),
        (n) => n.replace("B", { n: 1 }),
      ),
      otherValue: await sharesPromise(
        (n) => n.replace("B", { n: 1 }),
        (n) => n.replace("B", { n: 2 }),
      ),
      extraKey: await sharesPromise(
        (n) => n.replace("B", { n: 1 }),
        (n) => n.replace("B", { n: 1, extra: true }),
      ),
      arrays: await sharesPromise(
        (n) => n.replace("B", { list: [1, 2] }),
        (n) => n.replace("B", { list: [1, 2] }),
      ),
      otherElement: await sharesPromise(
        (n) => n.replace("B", { list: [1, 2] }),
        (n) => n.replace("B", { list: [1, 3] }),
      ),
      emptyObjects: await sharesPromise(
        (n) => n.replace("B", {}),
        (n) => n.replace("B", {}),
      ),
      dates: await sharesPromise(
        (n) => n.replace("B", { at: new Date(1) }),
        (n) => n.replace("B", { at: new Date(1) }),
      ),
      maps: await sharesPromise(
        (n) => n.replace("B", { m: new Map() }),
        (n) => n.replace("B", { m: new Map() }),
      ),
      arrayVsObject: await sharesPromise(
        (n) => n.replace("B", { v: [1] }),
        (n) => n.replace("B", { v: { 0: 1 } }),
      ),
    };
    expect(cases).toEqual({
      equal: true,
      otherValue: false,
      extraKey: false,
      arrays: true,
      otherElement: false,
      emptyObjects: true,
      dates: false,
      maps: false,
      arrayVsObject: false,
    });
  });

  it("bigint and circular params do not throw", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const other: Record<string, unknown> = {};
    other.self = other;
    const cases = {
      sameBigint: await sharesPromise(
        (n) => n.replace("Level", { id: 1n }),
        (n) => n.replace("Level", { id: 1n }),
      ),
      otherBigint: await sharesPromise(
        (n) => n.replace("Level", { id: 1n }),
        (n) => n.replace("Level", { id: 2n }),
      ),
      cyclicTwice: await sharesPromise(
        (n) => n.replace("Level", other),
        (n) => n.replace("Level", cyclic),
      ),
      sameCyclic: await sharesPromise(
        (n) => n.replace("Level", cyclic),
        (n) => n.replace("Level", cyclic),
      ),
    };
    expect(cases).toEqual({
      sameBigint: true,
      otherBigint: false,
      cyclicTwice: false,
      sameCyclic: true,
    });
  });

  it("depth 3 is equal, depth 4 is not compared", async () => {
    const cases = {
      depth3: await sharesPromise(
        (n) => n.replace("B", { a: { b: { c: 1 } } }),
        (n) => n.replace("B", { a: { b: { c: 1 } } }),
      ),
      depth4: await sharesPromise(
        (n) => n.replace("B", { a: { b: { c: { d: 1 } } } }),
        (n) => n.replace("B", { a: { b: { c: { d: 1 } } } }),
      ),
    };
    expect(cases).toEqual({ depth3: true, depth4: false });
  });

  it("clearHistory is part of the compare", async () => {
    const params = { n: 1 };
    const cases = {
      trueThenFalse: await sharesPromise(
        (n) => n.replace("B", params, { clearHistory: true }),
        (n) => n.replace("B", params, { clearHistory: false }),
      ),
      trueTwice: await sharesPromise(
        (n) => n.replace("B", params, { clearHistory: true }),
        (n) => n.replace("B", params, { clearHistory: true }),
      ),
      noneVsFalse: await sharesPromise(
        (n) => n.replace("B", params),
        (n) => n.replace("B", params, { clearHistory: false }),
      ),
    };
    expect(cases).toEqual({ trueThenFalse: false, trueTwice: true, noneVsFalse: true });
  });

  it("equal params share the running request", async () => {
    const engine = await boot();
    const exiting = gate();
    const started = gate();
    const A = defineScene("A", () => {
      onExit(async () => {
        started.open();
        await exiting.promise;
      });
    });
    try {
      await startScenes(
        engine,
        manifestOf(
          A,
          defineScene("B", () => {}),
        ),
        "A",
      );
      const navigator = navigatorOf(engine);

      const first = navigator.replace("B", { n: 1 });
      await started.promise; // the request is running: A is leaving
      const during = navigator.replace("B", { n: 1 });
      exiting.open();
      await Promise.all([first, during]);

      expect(during === first).toBe(true);
    } finally {
      exiting.open(); // the engine stop must never wait on this gate
    }
  });
});
