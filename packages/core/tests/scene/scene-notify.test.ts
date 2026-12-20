/**
 * @file `scene:enter`, `scene:leave`, `scene:stack` and `scene:error` notify (ADR 0013): the runtime
 * calls each listener and never waits for it. A listener that fails goes to the error bus.
 * "Stuck" is a listener that returns a promise that never settles. Real engines.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";

import * as bootstrap from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { boot, gate, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

const leanEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(leanEngines.splice(0).map((engine) => engine.stop()));
  await stopEngines();
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What `promise` settled with after `turns` macrotask turns: its value, `{ rejected: message }`, or "pending". */
async function settled(promise: Promise<unknown>, turns = 20): Promise<unknown> {
  let out: unknown = "pending";
  void promise.then(
    (value) => {
      out = value;
    },
    (error: unknown) => {
      out = { rejected: error instanceof Error ? error.message : String(error) };
    },
  );
  for (let turn = 0; turn < turns; turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

/** Every payload the error bus of `engine` carries, as `code hook message`. */
function watchBus(engine: GwenEngine): string[] {
  const seen: string[] = [];
  engine.errors.on((payload: GwenErrorPayload) => {
    seen.push(`${payload.code} ${String(payload.context?.hook)} ${payload.message}`);
  });
  return seen;
}

/** A scene whose `onEnter` throws `failure`. */
function broken(name: string, failure: Error): SceneFactory {
  return defineScene(name, () => {
    onEnter(() => {
      throw failure;
    });
  });
}

/** A scene with nothing in it. */
const plain = (name: string, options?: { overlay: "modal" }): SceneFactory =>
  defineScene(name, () => {}, options);

/** An engine started on the plain scene "A", with `more` registered beside it. */
async function startedOnA(...more: SceneFactory[]): Promise<GwenEngine> {
  const engine = await boot();
  await bootstrap.startScenes(engine, manifestOf(plain("A"), ...more), "A");
  return engine;
}

/** What `run` settles with while a listener of `name` never settles. */
async function whileStuck(
  engine: GwenEngine,
  name: "scene:enter" | "scene:stack" | "scene:error",
  run: () => Promise<unknown>,
): Promise<unknown> {
  const stuck = gate();
  engine.hooks.hook(name, () => stuck.promise);
  try {
    return await settled(run());
  } finally {
    stuck.open();
  }
}

const modal = { overlay: "modal" } as const;
const failed = { rejected: "target failed" };

describe("notify-only scene hooks", () => {
  it("enter never settles: replace", async () => {
    const engine = await startedOnA(plain("B"));
    const result = await whileStuck(engine, "scene:enter", () => navigatorOf(engine).replace("B"));
    expect(result).toEqual({ ok: true, scene: "B", from: "A" });
  });

  it("stack never settles: push", async () => {
    const engine = await startedOnA(plain("M", modal));
    const result = await whileStuck(engine, "scene:stack", () => navigatorOf(engine).push("M"));
    expect(result).toEqual({ ok: true, scene: "M", from: "A" });
  });

  it("enter never settles: push", async () => {
    const engine = await startedOnA(plain("M", modal));
    const result = await whileStuck(engine, "scene:enter", () => navigatorOf(engine).push("M"));
    expect(result).toEqual({ ok: true, scene: "M", from: "A" });
  });

  it("leave throws: replace ok", async () => {
    const engine = await startedOnA(plain("B"));
    const bus = watchBus(engine);
    engine.hooks.hook("scene:leave", () => {
      throw new Error("leave listener");
    });
    const navigator = navigatorOf(engine);

    const result = await settled(navigator.replace("B"));

    expect({ result, current: navigator.current, history: navigator.history, bus }).toEqual({
      result: { ok: true, scene: "B", from: "A" },
      current: "B",
      history: ["B"],
      bus: ["CORE:PLUGIN_RUNTIME_ERROR scene:leave leave listener"],
    });
  });

  it("error never settles: replace fails", async () => {
    const engine = await startedOnA(broken("B", new Error("target failed")));
    const navigator = navigatorOf(engine);
    const result = await whileStuck(engine, "scene:error", () => navigator.replace("B"));
    expect({ result, current: navigator.current }).toEqual({ result: failed, current: "A" });
  });

  it("second enter listener runs", async () => {
    const engine = await startedOnA(plain("B"));
    const calls: string[] = [];
    engine.hooks.hook("scene:enter", () => {
      calls.push("first");
      throw new Error("first listener");
    });
    engine.hooks.hook("scene:enter", () => {
      calls.push("second");
    });

    const result = await settled(navigatorOf(engine).replace("B"));

    expect({ result, calls }).toEqual({
      result: { ok: true, scene: "B", from: "A" },
      calls: ["first", "second"],
    });
  });

  it("error listener throws", async () => {
    const engine = await startedOnA(broken("B", new Error("target failed")));
    const bus = watchBus(engine);
    engine.hooks.hook("scene:error", () => {
      throw new Error("error listener");
    });

    const result = await settled(navigatorOf(engine).replace("B"));

    expect({ result, bus: bus.filter((line) => line.includes("scene:error")) }).toEqual({
      result: failed,
      bus: ["CORE:PLUGIN_RUNTIME_ERROR scene:error error listener"],
    });
  });

  it("enter never settles: rollback", async () => {
    const engine = await startedOnA(broken("B", new Error("target failed")));
    const navigator = navigatorOf(engine);
    const result = await whileStuck(engine, "scene:enter", () => navigator.replace("B"));
    expect({ result, current: navigator.current }).toEqual({ result: failed, current: "A" });
  });

  it.runIf(__GWEN_DEV__)("stack never settles: hot swap fails", async () => {
    const menu = (failure: Error | null): SceneFactory =>
      defineScene(
        "Menu",
        () => {
          onEnter(() => {
            if (failure !== null) throw failure;
          });
        },
        modal,
      );
    const engine = await startedOnA(menu(null));
    await navigatorOf(engine).push("Menu");
    const swap = () => bootstrap.sceneRuntimeOf(engine).hotReplace(menu(new Error("swap failed")));
    expect(await whileStuck(engine, "scene:stack", swap)).toEqual({ rejected: "swap failed" });
  });

  describe("lean build (scene navigation off)", () => {
    /** The entry points of a build with the flag off. The flag is read at load: each test reloads. */
    async function loadLean() {
      vi.stubGlobal("__GWEN_SCENE_NAV__", false);
      vi.resetModules();
      const lean = await import("../../src/bootstrap.js");
      const node = await import("../../src/node.js");
      const entry = await import("../../src/scene-entry.js");
      const engine = await node.createEngine({ maxEntities: 64 });
      leanEngines.push(engine);
      await engine.startExternal();
      return { engine, startScenes: lean.startScenes, ...entry };
    }

    it("enter never settles: lean start", async () => {
      const lean = await loadLean();
      const stuck = gate();
      lean.engine.hooks.hook("scene:enter", () => stuck.promise);
      const main = lean.defineScene("LeanMain", () => {});
      try {
        const started = lean.startScenes(lean.engine, manifestOf(main), "LeanMain");
        expect(await settled(started)).toBeUndefined();
      } finally {
        stuck.open();
      }
    });

    it("error never settles: lean start fails", async () => {
      const lean = await loadLean();
      const stuck = gate();
      const failure = new Error("lean enter failed");
      lean.engine.hooks.hook("scene:error", () => stuck.promise);
      const main = lean.defineScene("LeanBroken", () => {
        lean.onEnter(() => {
          throw failure;
        });
      });
      try {
        const started = lean.startScenes(lean.engine, manifestOf(main), "LeanBroken");
        expect(await settled(started)).toEqual({ rejected: "lean enter failed" });
      } finally {
        stuck.open();
      }
    });
  });
});
