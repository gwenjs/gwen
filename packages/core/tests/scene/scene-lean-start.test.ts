/** @file `startScenes` with the flag `__GWEN_SCENE_NAV__` off. The flag is read at load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    LeanTick: {};
    LeanRetry: {};
  }
}

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** The code under test, loaded fresh with the flag off. */
async function loadLean() {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const sceneEntry = await import("../../src/scene-entry.js");
  const system = await import("../../src/system/index.js");
  const index = await import("../../src/index.js");
  type Scene = ReturnType<typeof sceneEntry.defineScene>;

  const boot = async (): Promise<GwenEngine> => {
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    return engine;
  };
  /** `startScenes` of a manifest that registers `scenes`. */
  const start = (engine: GwenEngine, main: string | undefined, ...scenes: Scene[]) =>
    bootstrap.startScenes(engine, (registry) => scenes.forEach((s) => registry.register(s)), main);
  /** The `scene:enter` hook of `engine` as it fires. */
  const entered = (engine: GwenEngine): unknown[] => {
    const names: unknown[] = [];
    engine.hooks.hook("scene:enter", (name) => {
      names.push(name);
    });
    return names;
  };
  return { ...sceneEntry, ...system, onCleanup: index.onCleanup, boot, start, entered };
}

/** What `promise` rejected with, or a marker when it resolved. */
const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (error: unknown) => error,
  );

describe("startScenes with the scene navigation flag off", () => {
  it("flag off enters main once and provides no scenes service", async () => {
    const lean = await loadLean();
    const engine = await lean.boot();
    const hooked = lean.entered(engine);
    const seen: unknown[] = [];
    const scene = lean.defineScene("LeanMain", () => {
      seen.push("factory");
      lean.onEnter((params, info) => {
        seen.push(["enter", params, info]);
      });
    });

    const result = await lean.start(engine, "LeanMain", scene);

    expect({ result, seen, hooked, scenes: engine.tryInject("scenes") }).toEqual({
      result: undefined,
      seen: ["factory", ["enter", undefined, { from: null, fresh: true }]],
      hooked: ["LeanMain"],
      scenes: undefined,
    });
  });

  it("flag off, an undefined main enters nothing", async () => {
    const lean = await loadLean();
    const engine = await lean.boot();
    const hooked = lean.entered(engine);
    let built = 0;
    const scene = lean.defineScene("LeanIdle", () => {
      built++;
    });

    const result = await lean.start(engine, undefined, scene);

    expect({ result, built, hooked, scenes: engine.tryInject("scenes") }).toEqual({
      result: undefined,
      built: 0,
      hooked: [],
      scenes: undefined,
    });
  });

  it("flag off, stopping one of two engines leaves the other active", async () => {
    const lean = await loadLean();
    const first = await lean.boot();
    const second = await lean.boot();
    const owners: string[] = [];
    const cleanups: string[] = [];
    const exits: string[] = [];
    const scene = lean.defineScene("LeanTwice", () => {
      const owner = owners.length === 0 ? "first" : "second";
      owners.push(owner);
      lean.onCleanup(() => {
        cleanups.push(owner);
      });
      lean.onExit(() => {
        exits.push(owner);
      });
    });
    await lean.start(first, "LeanTwice", scene);
    await lean.start(second, "LeanTwice", scene);

    await first.stop();

    expect({
      owners,
      cleanups,
      exits,
      scenes: [first.tryInject("scenes"), second.tryInject("scenes")],
    }).toEqual({
      owners: ["first", "second"],
      cleanups: ["first"],
      exits: ["first"],
      scenes: [undefined, undefined],
    });
  });

  it("flag off, a scene system ticks after startScenes", async () => {
    const lean = await loadLean();
    const engine = await lean.boot();
    let ticks = 0;
    const Tick = lean.defineSystem("LeanTick", () => {
      lean.onUpdate(() => {
        ticks++;
      });
    });
    const scene = lean.defineScene("LeanTicking", () => {
      lean.useSystem(Tick());
    });
    await lean.start(engine, "LeanTicking", scene);
    const before = ticks;

    await engine.advance(1 / 60);

    expect({ before, after: ticks, scenes: engine.tryInject("scenes") }).toEqual({
      before: 0,
      after: 1,
      scenes: undefined,
    });
  });

  it("flag off, a failing factory or onEnter rejects and disposes once", async () => {
    const lean = await loadLean();
    const engine = await lean.boot();
    const factoryFailure = new Error("factory failed");
    const enterFailure = new Error("enter failed");
    const cleanups = { factory: 0, enter: 0 };
    let attempts = 0;
    let retryTicks = 0;
    const Retry = lean.defineSystem("LeanRetry", () => {
      lean.onUpdate(() => {
        retryTicks++;
      });
    });
    const badFactory = lean.defineScene("LeanBadFactory", () => {
      lean.onCleanup(() => {
        cleanups.factory++;
      });
      throw factoryFailure;
    });
    const badEnter = lean.defineScene("LeanBadEnter", () => {
      lean.onCleanup(() => {
        cleanups.enter++;
      });
      lean.useSystem(Retry());
      lean.onEnter(async () => {
        await Promise.resolve();
        if (attempts++ === 0) throw enterFailure;
      });
    });

    const fromFactory = await rejectionOf(lean.start(engine, "LeanBadFactory", badFactory));
    const fromEnter = await rejectionOf(lean.start(engine, "LeanBadEnter", badEnter));
    const afterRejections = { ...cleanups };
    const installed = engine.getStats().plugins.includes("LeanRetry");
    // The failed attempt left no system installed: the retry installs its own, which ticks.
    const retry = await rejectionOf(lean.start(engine, "LeanBadEnter", badEnter));
    await engine.advance(1 / 60);
    await engine.stop();

    expect({
      fromFactory,
      fromEnter,
      afterRejections,
      installed,
      retry,
      retryTicks,
      afterStop: cleanups,
      scenes: engine.tryInject("scenes"),
    }).toEqual({
      fromFactory: factoryFailure,
      fromEnter: enterFailure,
      afterRejections: { factory: 1, enter: 1 },
      installed: false,
      retry: "resolved",
      retryTicks: 1,
      afterStop: { factory: 1, enter: 2 },
      scenes: undefined,
    });
  });

  it("flag off, stop runs onExit once in call order", async () => {
    const lean = await loadLean();
    const engine = await lean.boot();
    const order: string[] = [];
    const scene = lean.defineScene("LeanExit", () => {
      lean.onExit(() => {
        order.push("first");
      });
      lean.onExit(async () => {
        await Promise.resolve();
        order.push("second");
      });
    });
    await lean.start(engine, "LeanExit", scene);

    await engine.stop();

    expect({ order, scenes: engine.tryInject("scenes") }).toEqual({
      order: ["first", "second"],
      scenes: undefined,
    });
  });
});
