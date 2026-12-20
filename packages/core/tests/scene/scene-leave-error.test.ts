/** @file A cleanup that throws while a scene is left is reported, and the move goes on (FIX-NAV-1). */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** A scene whose scope cleanup throws once, when it is disposed at the leave. */
function brittle(name: string, options?: { overlay: "modal" }) {
  let thrown = false; // once per scene: a second instance of it leaves cleanly
  return defineScene(
    name,
    () => {
      onCleanup(() => {
        if (thrown) return;
        thrown = true;
        throw new Error(`cleanup of ${name}`);
      });
    },
    options,
  );
}

/** What each move resolved or rejected with: a rejection shows as `{ rejected: message }`. */
async function settle(promise: Promise<unknown>): Promise<unknown> {
  const outcome = await promise.then(
    (result: unknown) => result,
    (error: unknown) => ({ rejected: error instanceof Error ? error.message : String(error) }),
  );
  return outcome;
}

/** Every payload the error bus gets, as the fields the contract names. */
function busOf(engine: GwenEngine) {
  const seen: {
    code: string;
    message: string;
    source: string | undefined;
    hook: unknown;
    level: string;
  }[] = [];
  engine.errors.on((event) => {
    seen.push({
      code: event.code,
      message: event.message,
      source: event.source,
      hook: event.context?.hook,
      level: event.level,
    });
  });
  return seen;
}

/** The scenes `scene:leave` told, in order. */
function leavesOf(engine: GwenEngine): string[] {
  const left: string[] = [];
  engine.hooks.hook("scene:leave", (name) => void left.push(name));
  return left;
}

const failure = (scene: string) => ({
  code: "CORE:PLUGIN_RUNTIME_ERROR",
  message: `cleanup of ${scene}`,
  source: `scene:${scene}`,
  hook: "scene:leave",
  level: "error",
});

describe("a failed leave", () => {
  it("replace: a cleanup that throws at the leave still enters the target", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    const left = leavesOf(engine);
    const enters: unknown[] = [];
    const B = defineScene("N1B", () => onEnter((_params, info) => void enters.push(info)));
    await startScenes(engine, manifestOf(brittle("N1A"), B), "N1A");
    const navigator = navigatorOf(engine);

    const result = await settle(navigator.replace("N1B"));

    expect({
      result,
      current: navigator.current,
      history: navigator.history,
      enters,
      bus,
      left,
    }).toEqual({
      result: { ok: true, scene: "N1B", from: "N1A" },
      current: "N1B",
      history: ["N1B"],
      enters: [{ from: "N1A", fresh: true }],
      bus: [failure("N1A")],
      left: ["N1A"],
    });
  });

  it("push: a cleanup that throws at the leave still grows the history", async () => {
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(
        brittle("N2A"),
        defineScene("N2B", () => {}),
      ),
      "N2A",
    );
    const navigator = navigatorOf(engine);

    const result = await settle(navigator.push("N2B"));

    expect({ result, current: navigator.current, history: navigator.history }).toEqual({
      result: { ok: true, scene: "N2B", from: "N2A" },
      current: "N2B",
      history: ["N2A", "N2B"],
    });
  });

  it("back: a cleanup that throws at the leave still enters the entry below", async () => {
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(
        defineScene("N3A", () => {}),
        brittle("N3B"),
      ),
      "N3A",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("N3B");

    const result = await settle(navigator.back());

    expect({ result, current: navigator.current, history: navigator.history }).toEqual({
      result: { ok: true, scene: "N3A", from: "N3B" },
      current: "N3A",
      history: ["N3A"],
    });
  });

  it("close: an overlay whose cleanup throws is closed and the close resolves ok", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    const left = leavesOf(engine);
    await startScenes(
      engine,
      manifestOf(
        defineScene("N4A", () => {}),
        brittle("N4M", { overlay: "modal" }),
      ),
      "N4A",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("N4M");

    const result = await settle(navigator.close("N4M"));

    expect({ result, stack: navigator.stack, bus, left }).toEqual({
      result: { ok: true, scene: "N4A", from: "N4M" },
      stack: ["N4A"],
      bus: [failure("N4M")],
      left: ["N4M"],
    });
  });

  it("close: a gate that throws on an overlay rejects and the overlay is dropped", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    const left = leavesOf(engine);
    await startScenes(
      engine,
      manifestOf(
        defineScene("N9A", () => {}),
        defineScene("N9M", () => {}, { overlay: "modal" }),
      ),
      "N9A",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("N9M");
    engine.hooks.hook("scene:beforeLeave", () => {
      throw new Error("gate");
    });

    const result = await settle(navigator.close("N9M"));

    expect({ result, stack: navigator.stack, bus, left }).toEqual({
      result: { rejected: "gate" },
      stack: ["N9A"],
      bus: [],
      left: [],
    });
  });

  it("replace closes every overlay although each cleanup throws", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    const left = leavesOf(engine);
    await startScenes(
      engine,
      manifestOf(
        brittle("N6A"),
        defineScene("N6B", () => {}),
        brittle("N6M1", { overlay: "modal" }),
        brittle("N6M2", { overlay: "modal" }),
      ),
      "N6A",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("N6M1");
    await navigator.push("N6M2");

    const result = await settle(navigator.replace("N6B"));

    expect({ result, stack: navigator.stack, bus, left }).toEqual({
      result: { ok: true, scene: "N6B", from: "N6A" },
      stack: ["N6B"],
      bus: [failure("N6M2"), failure("N6M1"), failure("N6A")],
      left: ["N6M2", "N6M1", "N6A"],
    });
  });

  it("boundary: a gate that throws before the leave keeps the scene, the next move leaves it", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    await startScenes(
      engine,
      manifestOf(
        brittle("N7A"),
        defineScene("N7B", () => {}),
      ),
      "N7A",
    );
    const navigator = navigatorOf(engine);
    const off = engine.hooks.hook("scene:beforeLeave", () => {
      throw new Error("gate");
    });

    const refused = await settle(navigator.replace("N7B"));
    const kept = [navigator.current, navigator.history, [...bus]];
    off();
    const result = await settle(navigator.replace("N7B"));

    expect({ refused, kept, result, current: navigator.current, bus }).toEqual({
      refused: { rejected: "gate" },
      kept: ["N7A", ["N7A"], []],
      result: { ok: true, scene: "N7B", from: "N7A" },
      current: "N7B",
      bus: [failure("N7A")],
    });
  });

  it("second call: replace back to the failed scene works and reports once", async () => {
    const engine = await boot();
    const bus = busOf(engine);
    await startScenes(
      engine,
      manifestOf(
        brittle("N8A"),
        defineScene("N8B", () => {}),
      ),
      "N8A",
    );
    const navigator = navigatorOf(engine);
    await settle(navigator.replace("N8B"));

    const result = await settle(navigator.replace("N8A"));

    expect({ result, current: navigator.current, history: navigator.history, bus }).toEqual({
      result: { ok: true, scene: "N8A", from: "N8B" },
      current: "N8A",
      history: ["N8A"],
      bus: [failure("N8A")],
    });
  });
});
