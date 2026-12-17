/**
 * @file The identical-request compare of the navigation queue: structure, depth 3, no
 * serialisation. Every test goes through `startScenes` and `engine.inject("scenes")`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  let failure: { error: unknown } | undefined;
  for (const engine of engines.splice(0)) {
    try {
      await engine.stop();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
});

/** An engine on scene `A`, with a target `T` that counts its entries. */
async function bootWithTarget(): Promise<{
  navigator: GwenSceneNavigator;
  entries: () => number;
}> {
  const engine = await createEngine();
  engines.push(engine);
  await engine.startExternal();
  let entries = 0;
  const A = defineScene("A", () => {});
  const T = defineScene("T", () => {
    onEnter(() => {
      entries++;
    });
  });
  await startScenes(
    engine,
    (registry) => {
      registry.register(A);
      registry.register(T);
    },
    "A",
  );
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return { navigator, entries: () => entries };
}

describe("scene navigation params", () => {
  it("bigint and circular params", async () => {
    const { navigator, entries } = await bootWithTarget();

    const first = navigator.replace("T", { id: 1n });
    const second = navigator.replace("T", { id: 1n });
    const bigint = await Promise.all([first, second]);
    const afterBigint = entries();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const loop = await navigator.replace("T", circular);
    const shallowFirst = navigator.replace("T", { a: { b: { c: 1 } } });
    const shallowSecond = navigator.replace("T", { a: { b: { c: 1 } } });
    const deepFirst = navigator.replace("T", { a: { b: { c: { d: 1 } } } });
    const deepSecond = navigator.replace("T", { a: { b: { c: { d: 1 } } } });
    const settled = await Promise.all([shallowFirst, shallowSecond, deepFirst, deepSecond]);

    expect({
      bigintSame: first === second,
      bigintOk: bigint.map((result) => result.ok),
      afterBigint,
      loopOk: loop.ok,
      depth3Same: shallowFirst === shallowSecond,
      depth4Same: deepFirst === deepSecond,
      depth4Results: [settled[2], settled[3]],
    }).toEqual({
      bigintSame: true,
      bigintOk: [true, true],
      afterBigint: 1,
      loopOk: true,
      depth3Same: true,
      depth4Same: false,
      depth4Results: [
        { ok: false, reason: "superseded" },
        { ok: true, scene: "T", from: "T" },
      ],
    });
  });

  it("clearHistory in the compare", async () => {
    const { navigator } = await bootWithTarget();

    const cleared = navigator.replace("T", { n: 1 }, { clearHistory: true });
    const kept = navigator.replace("T", { n: 1 }, { clearHistory: false });
    const again = navigator.replace("T", { n: 1 }, { clearHistory: false });
    const results = await Promise.all([cleared, kept]);

    expect({ keptIsAgain: kept === again, clearedIsKept: cleared === kept, results }).toEqual({
      keptIsAgain: true,
      clearedIsKept: false,
      results: [
        { ok: false, reason: "superseded" },
        { ok: true, scene: "T", from: "A" },
      ],
    });
  });
});
