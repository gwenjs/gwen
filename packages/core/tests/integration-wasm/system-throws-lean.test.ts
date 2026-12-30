/**
 * On real wasm with the flag `__GWEN_SCENE_NAV__` off, a system whose factory throws leaves nothing
 * behind. The flag is read at load: the test loads the sources after it sets the flag.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const STEP = 1 / 60;

afterEach(() => {
  vi.unstubAllGlobals();
});

async function loadLean() {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const scene = await import("../../src/scene/index.js");
  const system = await import("../../src/system/index.js");
  const index = await import("../../src/index.js");
  const harness = await import("./harness.js");
  return { ...bootstrap, ...scene, ...system, ...harness, onCleanup: index.onCleanup };
}

describe("a system whose factory throws, scene navigation off", () => {
  it("useSystem in a lean start leaves nothing", async () => {
    const lean = await loadLean();
    const calls: string[] = [];
    const boom = new Error("factory");
    const Bad = lean.defineSystem("ThrowsInLeanScene", () => {
      lean.onCleanup(() => void calls.push("onCleanup"));
      lean.onBeforeUpdate(() => void calls.push("onBeforeUpdate"));
      lean.onUpdate(() => void calls.push("onUpdate"));
      lean.onAfterUpdate(() => void calls.push("onAfterUpdate"));
      lean.onRender(() => void calls.push("onRender"));
      throw boom;
    });
    const Home = lean.defineScene("SystemThrowsLeanHome", () => {
      lean.useSystem(Bad());
    });
    const game = await lean.createRealEngine({
      variant: "light",
      maxEntities: 16,
    });
    try {
      const rejected: unknown = await lean
        .startScenes(game.engine, (registry) => registry.register(Home), "SystemThrowsLeanHome")
        .then(
          () => "resolved",
          (error: unknown) => error,
        );
      const navigator = game.engine.tryInject("scenes");
      await game.advance(2, STEP);
      await game.engine.stop();

      expect({ navigator, same: rejected === boom, calls }).toEqual({
        navigator: undefined,
        same: true,
        calls: ["onCleanup"],
      });
    } finally {
      await game.dispose();
    }
  });
});
