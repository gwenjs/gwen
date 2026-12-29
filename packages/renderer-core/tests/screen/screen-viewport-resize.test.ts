/** @file A new region of a known viewport changes its pixels. Real engine, real `ScreenPlugin`. */
import { describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { RenderHostPlugin, ScreenPlugin, StaticSizeProvider } from "../../src/index.js";

describe("ScreenPlugin, viewport regions", () => {
  it("a new region gives new pixels", async () => {
    const engine = await createEngine({ maxEntities: 4 });
    try {
      await engine.use(RenderHostPlugin());
      const sizeProvider = StaticSizeProvider({ width: 800, height: 600 });
      await engine.use(ScreenPlugin({ sizeProvider }));
      await engine.startExternal();
      const viewports = engine.inject("viewportManager");
      viewports.set("side", { x: 0, y: 0, width: 1, height: 1 });
      const info = engine.inject("screenService").getOrCreateInfo("side");
      expect({ ...info.pixels }).toEqual({ width: 800, height: 600 });

      viewports.set("side", { x: 0, y: 0, width: 0.5, height: 0.25 });
      expect({ ...info.pixels }).toEqual({ width: 400, height: 150 });
      viewports.set("side", { x: 0, y: 0, width: 1, height: 1 });
      expect({ ...info.pixels }).toEqual({ width: 800, height: 600 });
    } finally {
      await engine.stop();
    }
  });
});
