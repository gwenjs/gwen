import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { getCurrentScope } from "@gwenjs/kit";
import { RENDERER_CONTRACT_VERSION } from "@gwenjs/schema";
import type { LayerDef, RendererService } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import * as rendererCore from "../src/index.js";
import { RenderHostPlugin, useLayerParallax } from "../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

function renderer(name: string, layers: Record<string, LayerDef>): RendererService {
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers,
    mount() {},
    unmount() {},
    resize() {},
    getLayerElement() {
      throw new Error("the host is not bound to a root in this test");
    },
  };
}

describe("useLayerParallax outside a scope", () => {
  it("no scope writes and stays", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const engine = await createEngine({ maxEntities: 16 });
    engines.push(engine);
    await engine.use(RenderHostPlugin());
    const declared = renderer("renderer:r", {
      background: { order: 1, parallax: { x: 0.3, y: 0.3 } },
    });
    engine.inject("layerManager").register(declared);
    await engine.startExternal();

    let scopeSeen: unknown = "unset";
    engine.run(() => {
      scopeSeen = getCurrentScope();
      useLayerParallax("background", { x: 0.5, y: 0.5 });
    });

    expect(scopeSeen).toBeNull();
    expect(engine.inject("layerManager").getParallax("background")).toEqual({ x: 0.5, y: 0.5 });
    await engine.stop();
    expect(declared.layers.background?.parallax).toEqual({ x: 0.5, y: 0.5 });
  });
});
