/** `__GWEN_TWEENS__`: a build that can run no tween gives the engine no tween manager. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "../../src/node";
import { TweenPlugin } from "../../src/tween/engine-plugin";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TweenPlugin with __GWEN_TWEENS__ false", () => {
  it("flag off provides no manager", async () => {
    vi.stubGlobal("__GWEN_TWEENS__", false);
    const plugin = TweenPlugin();
    const engine = await createEngine({ maxEntities: 16 });
    try {
      await engine.use(plugin);
      await engine.startExternal();
      await engine.advance(1 / 60);
      expect({ name: plugin.name, manager: engine.tryInject("tween:manager") }).toEqual({
        name: "gwen:tween",
        manager: undefined,
      });
    } finally {
      await engine.stop();
    }
  });
});
