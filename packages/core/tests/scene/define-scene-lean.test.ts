/** @file A scene with `__GWEN_SCENE_NAV__` off: both transition hooks are no-ops, the scene is plain data. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

describe("a lean scene with the transition hooks", () => {
  it("a lean scene with onTransitionExit and onTransitionEnter is plain data and starts without an error", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const bootstrap = await import("../../src/bootstrap.js");
    const node = await import("../../src/node.js");
    const sceneEntry = await import("../../src/scene/index.js");
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const entered: unknown[] = [];
    engine.hooks.hook("scene:enter", (name) => {
      entered.push(name);
    });
    let runs = 0;
    const Lean = sceneEntry.defineScene("LeanTransitions", () => {
      runs += 1;
      sceneEntry.onTransitionExit(() => {});
      sceneEntry.onTransitionEnter(() => {});
    });

    const failure = await bootstrap
      .startScenes(engine, (registry) => registry.register(Lean), "LeanTransitions")
      .then(
        () => "resolved",
        (error: unknown) => error,
      );

    expect({ kind: typeof Lean, keys: Object.keys(Lean).sort(), failure, runs, entered }).toEqual({
      kind: "object",
      keys: ["factory", "sceneName"],
      failure: "resolved",
      runs: 1,
      entered: ["LeanTransitions"],
    });
  });
});
