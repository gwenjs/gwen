import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { useEngine } from "../../src/engine/engine-local.js";
import { defineScene, onPreload } from "../../src/scene-entry.js";
import { boot, manifestOf, stopEngines } from "./support/scene-nav-harness.js";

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
});
