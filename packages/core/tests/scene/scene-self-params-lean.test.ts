/** @file `self.params` with the flag `__GWEN_SCENE_NAV__` off. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("self.params on a lean start", () => {
  it("a lean start has undefined params", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    const selves: object[] = [];
    const main = defineScene("SelfLean", (self) => void selves.push(self));
    let navigator: unknown;

    const engine = await createEngine({ maxEntities: 64 });
    try {
      await engine.startExternal();
      await startScenes(engine, (registry) => registry.register(main), "SelfLean");
      navigator = engine.tryInject("scenes");
    } finally {
      await engine.stop();
    }

    expect(navigator).toBeUndefined();
    expect(selves).toHaveLength(1);
    expect(selves[0]).toHaveProperty("params", undefined);
  });
});
