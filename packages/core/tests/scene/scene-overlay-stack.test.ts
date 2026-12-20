/** @file The hook `scene:stack`: when it fires, with which stack and entries. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneName, SceneStackEntry } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenSceneOptions {
    /** A satellite key: core keeps it as data. */
    readonly freezeCoveredUi?: boolean;
  }
}

afterEach(stopEngines);

interface Call {
  readonly stack: GwenSceneName[];
  readonly entries: SceneStackEntry[];
  /** The holds live when the hook fired. */
  readonly holds: string[];
}

/** Record every call of `scene:stack` on `engine`, copied at the time of the call. */
function recordStack(engine: GwenEngine): Call[] {
  const calls: Call[] = [];
  engine.hooks.hook("scene:stack", (stack, entries) => {
    calls.push({
      stack: [...stack],
      entries: entries.map((entry) => ({ ...entry })),
      holds: [...engine.time.simulationHoldReasons],
    });
  });
  return calls;
}

const level = { name: "Level", kind: "scene", state: "active", options: {} };

describe("scene:stack", () => {
  it("scene:stack carries entries and options", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Level2", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal", freezeCoveredUi: true }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    const afterStart = calls.length;

    await navigator.push("Pause");
    const afterPush = calls.map(({ stack, entries }) => ({ stack, entries }));
    await navigator.back();
    const afterBack = calls.slice(1).map(({ stack }) => stack);
    await navigator.replace("Level2");
    await engine.stop();

    expect({ afterStart, afterPush, afterBack, total: calls.length }).toEqual({
      afterStart: 0,
      afterPush: [
        {
          stack: ["Level", "Pause"],
          entries: [
            { ...level, state: "covered" },
            {
              name: "Pause",
              kind: "modal",
              state: "active",
              options: { overlay: "modal", freezeCoveredUi: true },
            },
          ],
        },
      ],
      afterBack: [["Level"]],
      total: 2,
    });
  });

  it("close and a passthrough push each emit once, a passthrough covers nothing", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Toast", () => {}, { overlay: "passthrough" }),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("Toast");
    const states = navigator.entries.map((entry) => `${entry.name}:${entry.kind}:${entry.state}`);
    await navigator.push("Pause");
    await navigator.close("Pause");

    expect({ states, stacks: calls.map((call) => call.stack) }).toEqual({
      states: ["Level:scene:active", "Toast:passthrough:active"],
      stacks: [
        ["Level", "Toast"],
        ["Level", "Toast", "Pause"],
        ["Level", "Toast"],
      ],
    });
  });

  it("replace with open overlays emits once, after the hold is released", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Level2", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
        defineScene("Toast", () => {}, { overlay: "passthrough" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");
    await navigator.push("Toast");
    calls.length = 0;

    await navigator.replace("Level2");

    expect(calls).toEqual([
      { stack: ["Level2"], entries: [{ ...level, name: "Level2" }], holds: [] },
    ]);
  });

  it("a replace that fails after it closed the overlays emits once", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    const failure = new Error("the target cannot enter");
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
        defineScene("Broken", () => {
          onEnter(() => {
            throw failure;
          });
        }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");
    calls.length = 0;

    const rejected = await rejectionOf(navigator.replace("Broken"));

    expect({ sameError: rejected === failure, calls, stack: navigator.stack }).toEqual({
      sameError: true,
      calls: [{ stack: ["Level"], entries: [level], holds: [] }],
      stack: ["Level"],
    });
  });

  it("close whose scene:leave throws resolves", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    const bus: string[] = [];
    engine.errors.on((payload) => {
      bus.push(`${payload.code} ${String(payload.context?.hook)} ${payload.message}`);
    });
    engine.hooks.hook("scene:leave", (name) => {
      if (name === "Pause") throw new Error("a leave handler failed");
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");
    calls.length = 0;

    const result = await navigator.close("Pause");

    expect({ result, calls, stack: navigator.stack, bus }).toEqual({
      result: { ok: true, scene: "Level", from: "Pause" },
      calls: [{ stack: ["Level"], entries: [level], holds: [] }],
      stack: ["Level"],
      bus: ["CORE:PLUGIN_RUNTIME_ERROR scene:leave a leave handler failed"],
    });
  });

  it("a modal on one engine spares the other and its hook", async () => {
    const first = await boot();
    const second = await boot();
    const firstCalls = recordStack(first);
    const secondCalls = recordStack(second);
    for (const engine of [first, second]) {
      await startScenes(
        engine,
        manifestOf(
          defineScene("Level", () => {}),
          defineScene("Pause", () => {}, { overlay: "modal" }),
        ),
        "Level",
      );
    }

    await navigatorOf(first).push("Pause");

    expect({
      first: {
        paused: first.time.simulationPaused,
        stack: navigatorOf(first).stack,
        calls: firstCalls.length,
      },
      second: {
        paused: second.time.simulationPaused,
        stack: navigatorOf(second).stack,
        calls: secondCalls.length,
      },
    }).toEqual({
      first: { paused: true, stack: ["Level", "Pause"], calls: 1 },
      second: { paused: false, stack: ["Level"], calls: 0 },
    });
  });

  it("a refused or failed move emits nothing", async () => {
    const engine = await boot();
    const calls = recordStack(engine);
    const failure = new Error("the modal cannot open");
    const overlays = Array.from({ length: 9 }, (_, at) => `Over${at + 1}`);
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene(
          "Broken",
          () => {
            onEnter(() => {
              throw failure;
            });
          },
          { overlay: "modal" },
        ),
        defineScene("Pause", () => {}, { overlay: "modal" }),
        ...overlays.map((name) => defineScene(name, () => {}, { overlay: "passthrough" })),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    const refused = [await navigator.back(), await navigator.close("Pause")];
    const broken = await rejectionOf(navigator.push("Broken"));
    const afterRefusals = calls.length;
    await navigator.push("Pause");
    const afterPause = calls.length;
    refused.push(await navigator.push("Pause"));
    for (const name of overlays.slice(0, 7)) await navigator.push(name);
    const eight = calls.length;
    refused.push(await navigator.push("Over8"));

    expect({
      refused,
      sameError: broken === failure,
      counts: [afterRefusals, afterPause, eight, calls.length],
    }).toMatchObject({
      refused: [
        { ok: false, reason: "empty-history" },
        { ok: false, reason: "not-open" },
        { ok: false, reason: "already-open" },
        { ok: false, reason: "too-deep" },
      ],
      sameError: true,
      counts: [0, 1, 8, 8],
    });
  });
});
