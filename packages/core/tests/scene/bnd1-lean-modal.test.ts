/** @file `startScenes` with `__GWEN_SCENE_NAV__` off: a modal `main` is refused, a plain `main` is not. The flag is read at load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

async function loadLean() {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const sceneEntry = await import("../../src/scene-entry.js");

  const boot = async (): Promise<GwenEngine> => {
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    return engine;
  };
  const start = (
    engine: GwenEngine,
    main: string,
    ...scenes: ReturnType<typeof sceneEntry.defineScene>[]
  ) =>
    bootstrap.startScenes(engine, (registry) => scenes.forEach((s) => registry.register(s)), main);
  const entered = (engine: GwenEngine): unknown[] => {
    const names: unknown[] = [];
    engine.hooks.hook("scene:enter", (name) => {
      names.push(name);
    });
    return names;
  };
  return { ...sceneEntry, boot, start, entered };
}

/** What a rejected promise holds: the code and whether the message names `sceneNavigation`. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (error: unknown) =>
      error instanceof Error && "code" in error
        ? { code: error.code, names: error.message.includes("sceneNavigation") }
        : error,
  );

describe("startScenes with the scene navigation flag off and an overlay scene", () => {
  it("startScenes with the flag off and a modal main scene rejects with FEATURE_DISABLED", async () => {
    const lean = await loadLean();
    const refused = await lean.boot();
    const refusedHooks = lean.entered(refused);
    const allowed = await lean.boot();
    const allowedHooks = lean.entered(allowed);
    const built = { refused: 0, allowed: 0 };
    const Pause = lean.defineScene(
      "LeanPause",
      () => {
        built.refused++;
      },
      { overlay: "modal" },
    );
    const Main = lean.defineScene("LeanMainPlain", () => {});
    const Registered = lean.defineScene(
      "LeanRegistered",
      () => {
        built.allowed++;
      },
      { overlay: "modal" },
    );

    const failure = await failureOf(lean.start(refused, "LeanPause", Pause));
    // A plain main with a modal merely registered enters: only a modal `main` is refused.
    const plain = await failureOf(lean.start(allowed, "LeanMainPlain", Main, Registered));

    expect({ failure, plain, built, refusedHooks, allowedHooks }).toEqual({
      failure: { code: "CORE:FEATURE_DISABLED", names: true },
      plain: "resolved",
      built: { refused: 0, allowed: 0 },
      refusedHooks: [],
      allowedHooks: ["LeanMainPlain"],
    });
  });
});
