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
  frames,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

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

/** What `replace("B")` settled with and the scene in place, after each count of frames. */
async function afterFrames(engine: GwenEngine, move: Promise<NavigationResult>, steps: number[]) {
  const settled: NavigationResult[] = [];
  void move.then((result) => void settled.push(result));
  const seen: { settled: NavigationResult[]; current: string | null }[] = [];
  for (const count of steps) {
    await frames(engine, count);
    seen.push({ settled: [...settled], current: navigatorOf(engine).current });
  }
  return seen;
}

/** A stuck leave hook, with a hold of the simulation or not: 47 frames, then 6 more. */
async function stuckLeave(hold: boolean) {
  const { engine, navigator } = await started();
  engine.hooks.hook("scene:transition:leave", NEVER);
  const release = hold ? engine.time.holdSimulation("game") : () => {};
  const seen = await afterFrames(engine, navigator.replace("B"), [47, 6]);
  release();
  return seen;
}

const CUT = [
  { settled: [], current: "A" },
  { settled: [{ ok: true, scene: "B", from: "A" }], current: "B" },
];

describe("the cap of a transition", () => {
  it("a stuck leave hook is cut at 5 s", async () => {
    expect(await stuckLeave(false)).toEqual(CUT);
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
    expect(await stuckLeave(true)).toEqual(CUT);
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
