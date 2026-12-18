/** @file `canEnter` against the flag `__GWEN_SCENE_GUARDS__`, read once at module load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("canEnter and the sceneGuards flag", () => {
  it("canEnter with the flag off throws FEATURE_DISABLED", async () => {
    vi.stubGlobal("__GWEN_SCENE_GUARDS__", false);
    vi.resetModules();
    const { defineScene } = await import("../../src/scene-entry.js");

    const thrown = (() => {
      try {
        defineScene("Guarded", () => {}, { canEnter: () => true });
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    const plain = defineScene("Plain", () => {});

    expect({ thrown, plain: plain.sceneName }).toMatchObject({
      thrown: {
        code: CoreErrorCodes.FEATURE_DISABLED,
        message: expect.stringContaining("sceneGuards"),
      },
      plain: "Plain",
    });
  });
});
