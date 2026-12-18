/**
 * @file A transition hook is cut after 5 s of engine real time: one warning, the move goes on.
 * Real engines, through `startScenes`, the `scenes` service and `engine.advance`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry, NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const FRAME = 0.1;

const NEVER = (): Promise<void> => new Promise<void>(() => {});

/** An engine in scene `A`, and the entries its logger got. */
async function started(extra = defineScene("B", () => {})) {
  const entries: GwenLogEntry[] = [];
  const engine = await boot({
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  await startScenes(engine, manifestOf(...plainScenes("A"), extra), "A");
  return { engine, navigator: navigatorOf(engine), entries };
}

/**
 * Advance `count` frames of 0.1 s. A macrotask passes after each one, as between two frames of a
 * real loop: the move runs on to its next real wait before the next frame counts.
 */
async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await engine.advance(FRAME);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** The move of `replace("B")`, the results it settled with and the scene in place, after frames. */
async function afterFrames(engine: GwenEngine, move: Promise<NavigationResult>, steps: number[]) {
  const settled: NavigationResult[] = [];
  void move.then((result) => void settled.push(result));
  const seen: { settled: NavigationResult[]; current: string | null }[] = [];
  const navigator = navigatorOf(engine);
  for (const count of steps) {
    await frames(engine, count);
    seen.push({ settled: [...settled], current: navigator.current });
  }
  return seen;
}

describe("the cap of a transition", () => {
  it("a stuck leave hook is cut at 5 s", async () => {
    const { engine, navigator } = await started();
    engine.hooks.hook("scene:transition:leave", NEVER);

    const seen = await afterFrames(engine, navigator.replace("B"), [47, 6]);

    expect(seen).toEqual([
      { settled: [], current: "A" },
      { settled: [{ ok: true, scene: "B", from: "A" }], current: "B" },
    ]);
  });

  it("the cut warns once", async () => {
    const warnings = async (hook: "leave" | "enter"): Promise<string[]> => {
      const { engine, navigator, entries } = await started();
      engine.hooks.hook(`scene:transition:${hook}`, NEVER);
      await afterFrames(engine, navigator.replace("B"), [60]);
      return entries.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    };

    const tail = "did not end within 5 s. The navigation goes on without it.";
    expect({ leave: await warnings("leave"), enter: await warnings("enter") }).toEqual({
      leave: [`[scene] The leave transition from "A" to "B" ${tail}`],
      enter: [`[scene] The enter transition from "A" to "B" ${tail}`],
    });
  });

  it("the cap counts real time under a hold", async () => {
    const { engine, navigator } = await started();
    engine.hooks.hook("scene:transition:leave", NEVER);
    const release = engine.time.holdSimulation("game");

    const seen = await afterFrames(engine, navigator.replace("B"), [47, 6]);
    release();

    expect(seen).toEqual([
      { settled: [], current: "A" },
      { settled: [{ ok: true, scene: "B", from: "A" }], current: "B" },
    ]);
  });

  it("a rejecting leave hook leaves A in place", async () => {
    const cleanups: string[] = [];
    const Target = defineScene("B", () => {
      onCleanup(() => void cleanups.push("B"));
    });
    const { engine, navigator } = await started(Target);
    const failure = new Error("fade failed");
    engine.hooks.hook("scene:transition:leave", () => {
      throw failure;
    });
    const history = [...navigator.history];
    const listeners = engine.getStats().hookListeners;

    const thrown = await rejectionOf(navigator.replace("B"));

    expect({
      thrown,
      current: navigator.current,
      history: navigator.history,
      cleanups,
      listeners: engine.getStats().hookListeners - listeners,
    }).toEqual({ thrown: failure, current: "A", history, cleanups: ["B"], listeners: 0 });
  });
});
