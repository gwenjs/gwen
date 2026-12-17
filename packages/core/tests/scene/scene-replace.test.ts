/**
 * @file `replace` of the scene navigator: unknown scene, the `navigation` hold, a failed enter,
 * hook order and the members that are not available yet. Every test starts a real engine with
 * `startScenes` and reaches the navigator with `engine.inject("scenes")`.
 */

import { afterEach, describe, expect, it } from "vitest";
import { CoreErrorCodes } from "@gwenjs/schema";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";

declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    ReplaceHeld: {};
  }
}

const engines: GwenEngine[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine();
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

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

/** A manifest that registers each given scene. */
function manifestOf(
  ...scenes: SceneFactory[]
): (registry: { register(s: SceneFactory): void }) => void {
  return (registry) => {
    for (const scene of scenes) registry.register(scene);
  };
}

/** The navigator of `engine`. A missing one fails here, on an assertion, not on a later read. */
function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

/** What a rejected promise carried, or the value it resolved with. */
async function outcomeOf(promise: Promise<unknown>): Promise<{ code?: unknown; text?: string }> {
  try {
    await promise;
    return {};
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && "message" in error) {
      return { code: error.code, text: String(error.message) };
    }
    return { text: String(error) };
  }
}

describe("scene replace", () => {
  it("unknown scene rejects SCENE_UNKNOWN", async () => {
    const engine = await boot();
    const empty = await boot();
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        defineScene("B", () => {}),
      ),
      "A",
    );
    await startScenes(empty, manifestOf(), undefined);

    const listed = await outcomeOf(navigatorOf(engine).replace("Nope"));
    const none = await outcomeOf(navigatorOf(empty).replace("Nope"));

    expect({
      code: [listed.code, none.code],
      listed: listed.text?.includes('Scene "Nope" is not registered. Known scenes: A, B.'),
      none: none.text?.includes('Scene "Nope" is not registered. Known scenes: none.'),
      current: [navigatorOf(engine).current, navigatorOf(empty).current],
    }).toEqual({
      code: [CoreErrorCodes.SCENE_UNKNOWN, CoreErrorCodes.SCENE_UNKNOWN],
      listed: true,
      none: true,
      current: ["A", null],
    });
  });

  it("hold navigation during the move", async () => {
    const engine = await boot();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let leaving: () => void = () => {};
    const exiting = new Promise<void>((resolve) => {
      leaving = resolve;
    });
    const seen: { reasons: readonly string[]; current: string | null }[] = [];
    const entering: (string | null)[] = [];
    let ticks = 0;
    const Counter = defineSystem("ReplaceCounter", () => {
      onUpdate(() => {
        ticks++;
      });
    });
    const A = defineScene("A", () => {
      onExit(async () => {
        seen.push({
          reasons: [...engine.time.simulationHoldReasons],
          current: navigatorOf(engine).current,
        });
        leaving();
        await gate;
      });
    });
    const B = defineScene("B", () => {
      useSystem(Counter());
      onEnter(() => {
        entering.push(navigatorOf(engine).current);
      });
    });
    try {
      await startScenes(engine, manifestOf(A, B), "A");

      const moving = navigatorOf(engine).replace("B");
      await exiting;
      await engine.advance(1 / 60);
      const ticksDuring = ticks;
      release();
      await moving;
      const reasonsAfter = [...engine.time.simulationHoldReasons];
      await engine.advance(1 / 60);

      expect({ seen, entering, ticksDuring, reasonsAfter, ticksAfter: ticks }).toEqual({
        seen: [{ reasons: ["navigation"], current: "A" }],
        entering: ["A"],
        ticksDuring: 0,
        reasonsAfter: [],
        ticksAfter: 1,
      });
    } finally {
      release(); // the engine stop must never wait on this gate
    }
  });

  it("hold released when enter fails", async () => {
    const engine = await boot();
    const failure = new Error("onEnter rejects");
    const A = defineScene("A", () => {});
    const B = defineScene("B", () => {
      onEnter(() => {
        throw failure;
      });
    });
    await startScenes(engine, manifestOf(A, B), "A");

    const rejected = await navigatorOf(engine)
      .replace("B")
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect({
      sameError: rejected === failure,
      reasons: [...engine.time.simulationHoldReasons],
    }).toEqual({ sameError: true, reasons: [] });
  });

  it("hooks order", async () => {
    const engine = await boot();
    const A = defineScene("A", () => {});
    const B = defineScene("B", () => {});
    await startScenes(engine, manifestOf(A, B), "A");
    const order: string[] = [];
    engine.hooks.hook("scene:beforeLeave", (name) => {
      order.push(`beforeLeave:${name}`);
    });
    engine.hooks.hook("scene:leave", (name) => {
      order.push(`leave:${name}`);
    });
    engine.hooks.hook("scene:enter", (name, params) => {
      order.push(`enter:${name}:${JSON.stringify(params)}`);
    });

    await navigatorOf(engine).replace("B", { level: 3 });

    expect(order).toEqual(["beforeLeave:A", "leave:A", 'enter:B:{"level":3}']);
  });

  it("a system that cannot be uninstalled does not stop the move", async () => {
    const engine = await boot();
    let exits = 0;
    const Low = defineSystem("ReplaceLow", () => {});
    const Held = defineSystem("ReplaceHeld", () => {});
    const A = defineScene("A", () => {
      useSystem(Low());
      useSystem(Held());
      onExit(() => {
        exits++;
      });
    });
    const B = defineScene("B", () => {});
    await startScenes(engine, manifestOf(A, B), "A");
    // Another plugin needs ReplaceHeld, so `unuse("ReplaceHeld")` rejects with PLUGIN_IN_USE.
    await engine.use({
      name: "ReplaceDependent",
      requires: { plugins: ["ReplaceHeld"] },
      setup() {},
    });
    const navigator = navigatorOf(engine);

    const result = await navigator.replace("B");
    const installed = engine.getStats().plugins;

    expect({
      result,
      current: navigator.current,
      exits,
      lowGone: !installed.includes("ReplaceLow"),
      heldStays: installed.includes("ReplaceHeld"),
    }).toEqual({
      result: { ok: true, scene: "B", from: "A" },
      current: "B",
      exits: 1,
      lowGone: true,
      heldStays: true,
    });
  });

  it("a failed leave clears current and never exits the scene twice", async () => {
    const engine = await boot();
    const failure = new Error("cleanup rejects");
    let exits = 0;
    const A = defineScene("A", () => {
      onCleanup(() => {
        throw failure;
      });
      onExit(() => {
        exits++;
      });
    });
    const B = defineScene("B", () => {});
    await startScenes(engine, manifestOf(A, B), "A");
    const navigator = navigatorOf(engine);

    const rejected = await navigator.replace("B").then(
      () => undefined,
      (error: unknown) => error,
    );
    const afterFailure = {
      current: navigator.current,
      reasons: [...engine.time.simulationHoldReasons],
    };
    const again = await navigator.replace("B");

    expect({ sameError: rejected === failure, afterFailure, again, exits }).toEqual({
      sameError: true,
      afterFailure: { current: null, reasons: [] },
      again: { ok: true, scene: "B", from: null },
      exits: 1,
    });
  });

  it("later members are inert", async () => {
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        defineScene("B", () => {}),
      ),
      "A",
    );
    const navigator = navigatorOf(engine);

    const results = await Promise.all([
      navigator.push("B"),
      navigator.back(),
      navigator.close("B"),
    ]);

    expect({ entries: navigator.entries, kept: navigator.kept, results }).toEqual({
      entries: [],
      kept: 0,
      results: [
        { ok: false, reason: "denied", message: "push is not available yet" },
        { ok: false, reason: "denied", message: "back is not available yet" },
        { ok: false, reason: "denied", message: "close is not available yet" },
      ],
    });
  });
});
