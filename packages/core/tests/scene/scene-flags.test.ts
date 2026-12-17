/** @file `useScenes()` against the flag `__GWEN_SCENE_NAV__`, read once at module load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";

declare const __GWEN_DEV__: boolean;

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** `use-scenes.ts` loaded fresh. A missing file fails on an assertion, not on the import. */
async function loadUseScenes() {
  const loaded = await import("../../src/scene/runtime/use-scenes.js").catch(() => undefined);
  expect(loaded, "src/scene/runtime/use-scenes.ts exports useScenes").toBeDefined();
  if (loaded === undefined) throw new Error("use-scenes.ts is missing");
  return loaded;
}

const DEV_WHAT =
  'useScenes() needs the build feature "sceneNavigation", which is off in this build. The gwen:features plugin turns it on when it finds the use in src/. Set features.sceneNavigation = true in gwen.config.ts when the use is built at run time.';
const PROD_WHAT = "features.sceneNavigation is off (useScenes())";

describe("useScenes and the scene navigation flag", () => {
  it("useScenes throws CORE:FEATURE_DISABLED when the flag is off", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const { useScenes } = await loadUseScenes();
    const { GwenError } = await import("@gwenjs/schema");
    const what = __GWEN_DEV__ ? DEV_WHAT : PROD_WHAT;

    expect(() => useScenes()).toThrow(GwenError);
    expect(() => useScenes()).toThrow(
      expect.objectContaining({
        code: CoreErrorCodes.FEATURE_DISABLED,
        message: expect.stringContaining(`[useScenes()] ${what}\n`),
      }),
    );
  });

  it("useScenes with the flag undefined returns the scenes service", async () => {
    vi.unstubAllGlobals();
    vi.resetModules();
    const { useScenes } = await loadUseScenes();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene } = await import("../../src/scene-entry.js");
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    const scene = defineScene("FlagMain", () => {});
    await startScenes(engine, (registry) => registry.register(scene), "FlagMain");

    const service = engine.run(() => useScenes());

    expect({ same: service === engine.inject("scenes"), current: service.current }).toEqual({
      same: true,
      current: "FlagMain",
    });
  });
});
