/** @file `keepAlive` against the flag `__GWEN_SCENE_KEEPALIVE__`, read once at module load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Load `defineScene` with the flag set to `flag`, then define a scene with `options`: its name, or what it threw. */
async function defineWith(flag: boolean, options: { keepAlive: boolean }): Promise<unknown> {
  vi.stubGlobal("__GWEN_SCENE_KEEPALIVE__", flag);
  vi.resetModules();
  const { defineScene } = await import("../../src/scene-entry.js");
  try {
    return defineScene("Town", () => {}, options).sceneName;
  } catch (error) {
    return error;
  }
}

describe("keepAlive and the sceneKeepAlive flag", () => {
  it("flag off throws FEATURE_DISABLED", async () => {
    const offAndKept = await defineWith(false, { keepAlive: true });
    const offAndNotKept = await defineWith(false, { keepAlive: false });
    const onAndKept = await defineWith(true, { keepAlive: true });

    expect({ offAndNotKept, onAndKept }).toEqual({ offAndNotKept: "Town", onAndKept: "Town" });
    expect(offAndKept).toMatchObject({
      code: CoreErrorCodes.FEATURE_DISABLED,
      message: expect.stringContaining("sceneKeepAlive"),
    });
  });
});
