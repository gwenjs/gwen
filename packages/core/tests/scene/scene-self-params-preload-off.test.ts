/** @file `self.params` with the flag `__GWEN_SCENE_PRELOAD__` off. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("self.params and the scenePreload flag", () => {
  it("preload off keeps the params", async () => {
    vi.stubGlobal("__GWEN_SCENE_PRELOAD__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    // The flag is off for the modules of this test.
    expect(() => defineScene("SelfPreload", () => {}, { preload: () => {} })).toThrow(
      expect.objectContaining({ code: CoreErrorCodes.FEATURE_DISABLED }),
    );
    const seen: unknown[] = [];
    const replaced = { index: 1 };
    const pushed = { index: 2 };
    const paused = { index: 3 };
    const menu = defineScene("SelfMenu", () => {});
    const level = defineScene("SelfLevel", (self) => void seen.push(self.params));
    const shop = defineScene("SelfShop", (self) => void seen.push(self.params));
    const pause = defineScene("SelfPause", (self) => void seen.push(self.params), {
      overlay: "modal",
    });

    const engine = await createEngine({ maxEntities: 64 });
    try {
      await engine.startExternal();
      await startScenes(
        engine,
        (registry) => [menu, level, shop, pause].forEach((scene) => registry.register(scene)),
        "SelfMenu",
      );
      const scenes = engine.tryInject("scenes");

      await scenes?.replace("SelfLevel", replaced);
      await scenes?.push("SelfShop", pushed);
      await scenes?.push("SelfPause", paused);
    } finally {
      await engine.stop();
    }

    expect(seen).toHaveLength(3);
    expect(seen[0]).toBe(replaced);
    expect(seen[1]).toBe(pushed);
    expect(seen[2]).toBe(paused);
  });
});
