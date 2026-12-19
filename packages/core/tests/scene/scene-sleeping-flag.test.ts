/** @file `sleeping` against the flag `__GWEN_SCENE_KEEPALIVE__`, read once at module load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

describe("sleeping and the sceneKeepAlive flag", () => {
  it("flag off gives the same frozen empty array", async () => {
    vi.stubGlobal("__GWEN_SCENE_KEEPALIVE__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const scenes = [defineScene("Town", () => {}), defineScene("House", () => {})];
    await startScenes(engine, (r) => scenes.forEach((scene) => r.register(scene)), "Town");
    const navigator = engine.inject("scenes");
    await navigator.push("House");

    const first = navigator.sleeping;
    const second = navigator.sleeping;

    expect({ first, same: first === second, frozen: Object.isFrozen(first) }).toEqual({
      first: [],
      same: true,
      frozen: true,
    });
  });
});
