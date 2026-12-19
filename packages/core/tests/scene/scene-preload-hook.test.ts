import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { useEngine } from "../../src/engine/engine-local.js";
import { defineScene, onPreload } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

const sharedCounts = new Map<GwenEngine, number>();

const SharedScene = defineScene("SharedPreload", () => {
  onPreload(() => {
    const current = useEngine();
    sharedCounts.set(current, (sharedCounts.get(current) ?? 0) + 1);
  });
});

afterEach(stopEngines);

describe("onPreload scene:preload", () => {
  it("two engines run a shared scene definition once each", async () => {
    const engineA = await boot();
    const engineB = await boot();
    sharedCounts.clear();

    await startScenes(engineA, manifestOf(SharedScene), "SharedPreload");
    expect(sharedCounts.get(engineA) ?? 0).toBe(1);
    expect(sharedCounts.get(engineB) ?? 0).toBe(0);

    await startScenes(engineB, manifestOf(SharedScene), "SharedPreload");
    expect(sharedCounts.get(engineB) ?? 0).toBe(1);
    expect(sharedCounts.get(engineA) ?? 0).toBe(1);
  });

  it("the callbacks of one scene start before either resolves", async () => {
    const engine = await boot();
    const started: string[] = [];
    const held = gate();
    const Home = defineScene("ParallelHome", () => {});
    const Scene = defineScene("ParallelPreload", () => {
      onPreload(async () => {
        started.push("a");
        await held.promise;
      });
      onPreload(async () => {
        started.push("b");
        await held.promise;
      });
    });
    await startScenes(engine, manifestOf(Home, Scene), "ParallelHome");
    const moving = navigatorOf(engine).replace("ParallelPreload");
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(started).toEqual(["a", "b"]);
    } finally {
      held.open();
      await moving;
    }
  });

  it("a callback that throws synchronously rejects the preload and the next callback still starts", async () => {
    const engine = await boot();
    const boom = new Error("boom");
    const started: string[] = [];
    const Home = defineScene("ThrowHome", () => {});
    const Scene = defineScene("ThrowPreload", () => {
      onPreload(() => {
        throw boom;
      });
      onPreload(() => {
        started.push("b");
      });
    });
    await startScenes(engine, manifestOf(Home, Scene), "ThrowHome");

    const thrown = await rejectionOf(navigatorOf(engine).replace("ThrowPreload"));

    expect({ thrown, started }).toMatchObject({
      thrown: { code: CoreErrorCodes.SCENE_PRELOAD_FAILED, cause: boom },
      started: ["b"],
    });
  });
});
