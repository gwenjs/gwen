/** @file `keepAlive` against the flag `__GWEN_SCENE_KEEPALIVE__`, read once at module load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keepAlive and the sceneKeepAlive flag", () => {
  it("flag off throws FEATURE_DISABLED", async () => {
    vi.stubGlobal("__GWEN_SCENE_KEEPALIVE__", false);
    vi.resetModules();
    const { defineScene } = await import("../../src/scene-entry.js");

    const thrown = (() => {
      try {
        defineScene("Town", () => {}, { keepAlive: true });
        return undefined;
      } catch (error) {
        return error;
      }
    })();

    expect(thrown).toMatchObject({
      code: CoreErrorCodes.FEATURE_DISABLED,
      message: expect.stringContaining("sceneKeepAlive"),
    });
  });
});
