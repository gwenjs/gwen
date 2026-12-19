import { describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { getCurrentScope } from "@gwenjs/kit";
import type { LayerDef, RendererService } from "@gwenjs/schema";
import { recorder, surface } from "./helpers/render-host.js";
import * as rendererCore from "../src/index.js";
import { RenderHostPlugin, useLayerParallax } from "../src/index.js";

/** A layers renderer that declares `layers` and draws nothing (never mounted). */
const renderer = (name: string, layers: Record<string, LayerDef>): RendererService => ({
  ...surface(name, 1, recorder()),
  kind: "layers",
  layers,
});

describe("useLayerParallax outside a scope", () => {
  it("no scope writes and stays", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const engine = await createEngine({ maxEntities: 16 });
    try {
      await engine.use(RenderHostPlugin());
      const declared = renderer("renderer:r", { bg: { order: 1, parallax: { x: 0.3, y: 0.3 } } });
      engine.inject("layerManager").register(declared);
      let scope: unknown = "unset";
      engine.run(() => {
        scope = getCurrentScope();
        useLayerParallax("bg", { x: 0.5, y: 0.5 });
      });
      expect(scope).toBeNull();
      expect(declared.layers.bg?.parallax).toEqual({ x: 0.5, y: 0.5 });
    } finally {
      await engine.stop();
    }
  });
});
