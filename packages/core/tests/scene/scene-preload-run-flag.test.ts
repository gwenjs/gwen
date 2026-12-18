/** @file `preload` and `onPreload` against the flag `__GWEN_SCENE_PRELOAD__`, read once at module load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("preload and the scenePreload flag", () => {
  it("scenePreload off throws", async () => {
    vi.stubGlobal("__GWEN_SCENE_PRELOAD__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene, onPreload } = await import("../../src/scene-entry.js");
    const disabled = expect.objectContaining({
      code: CoreErrorCodes.FEATURE_DISABLED,
      message: expect.stringContaining("scenePreload"),
    });

    expect(() => defineScene("WithOption", () => {}, { preload: () => {} })).toThrow(disabled);

    const engine = await createEngine({ maxEntities: 64 });
    try {
      await engine.startExternal();
      const factory = defineScene("WithFactory", () => onPreload(() => {}));
      const register = (r: { register(scene: typeof factory): void }) => r.register(factory);
      await expect(startScenes(engine, register, "WithFactory")).rejects.toEqual(disabled);
    } finally {
      await engine.stop();
    }
  });
});
