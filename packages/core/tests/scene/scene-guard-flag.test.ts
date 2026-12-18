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

  it("a redirect of a push needs the flag of its target", async () => {
    vi.stubGlobal("__GWEN_SCENE_HISTORY__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    const engine = await createEngine({ maxEntities: 64 });
    try {
      await engine.startExternal();
      const scenes = [
        defineScene("Home", () => {}),
        defineScene("Login", () => {}),
        defineScene("Menu", () => {}, {
          overlay: "modal",
          canEnter: () => ({ kind: "redirect", scene: "Login" }),
        }),
      ];
      await startScenes(engine, (registry) => scenes.forEach((s) => registry.register(s)), "Home");
      const navigator = engine.inject("scenes");

      const direct = await navigator.push("Login").catch((error: unknown) => error);
      const redirected = await navigator.push("Menu").catch((error: unknown) => error);

      expect({ direct, redirected, history: navigator.history }).toMatchObject({
        direct: { code: CoreErrorCodes.FEATURE_DISABLED },
        redirected: {
          code: CoreErrorCodes.FEATURE_DISABLED,
          message: expect.stringContaining("sceneHistory"),
        },
        history: ["Home"],
      });
    } finally {
      await engine.stop();
    }
  });
});
