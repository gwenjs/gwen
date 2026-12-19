/** @file A scene owns the layer parallax it writes: its end undoes it. Real engine, real scenes. */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { GwenError, RENDERER_CONTRACT_VERSION } from "@gwenjs/schema";
import type { LayerDef, RendererService } from "@gwenjs/schema";
import type { GwenEngine } from "#gwen/core";
import { defineScene } from "#gwen/scene";
import * as rendererCore from "@gwenjs/renderer-core";
import { RenderHostPlugin, useLayerParallax } from "@gwenjs/renderer-core";
import { runScenes } from "./fixtures/scene-driver/index";

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A renderer that declares `layers` and draws nothing. */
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

/** A started engine with the render host and `services` registered, stopped after the test. */
async function boot(...services: RendererService[]): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const service of services) engine.inject("layerManager").register(service);
  await engine.startExternal();
  return engine;
}

describe("scene-owned layer parallax", () => {
  it("returns to declared or 1,1", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const first = renderer("renderer:first", {
      background: { order: 1, parallax: { x: 0.3, y: 0.3 } },
      plain: { order: 2 },
      shared: { order: 3, parallax: { x: 0.2, y: 0.2 } },
    });
    const second = renderer("renderer:second", {
      shared: { order: 3, parallax: { x: 0.9, y: 0.9 } },
    });
    const engine = await boot(first, second);
    const layers = engine.inject("layerManager");
    const A = defineScene("A", () => {
      useLayerParallax("background", { x: 0.5, y: 0.5 });
      useLayerParallax("plain", { x: 0.5, y: 0.5 });
      useLayerParallax("shared", { x: 0.6, y: 0.6 });
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    expect(layers.getParallax("background")).toEqual({ x: 0.5, y: 0.5 });

    await engine.inject("scenes").replace("B");

    expect(layers.getParallax("background")).toEqual({ x: 0.3, y: 0.3 });
    expect(layers.getParallax("plain")).toEqual({ x: 1, y: 1 });
    // The first declaring renderer gives the value; the restore writes it to every declarer.
    expect(first.layers.shared?.parallax).toEqual({ x: 0.2, y: 0.2 });
    expect(second.layers.shared?.parallax).toEqual({ x: 0.2, y: 0.2 });
  });

  it("nested scopes restore one level", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const engine = await boot(
      renderer("renderer:r", { background: { order: 1, parallax: { x: 0.3, y: 0.3 } } }),
    );
    const layers = engine.inject("layerManager");
    const A = defineScene("A", () => {
      useLayerParallax("background", { x: 0.5, y: 0.5 });
    });
    const B = defineScene(
      "B",
      () => {
        useLayerParallax("background", { x: 0.8, y: 0.8 });
      },
      { overlay: "modal" },
    );
    const C = defineScene("C", () => {});
    await runScenes(engine, [A, B, C], "A");
    expect(layers.getParallax("background")).toEqual({ x: 0.5, y: 0.5 });

    await engine.inject("scenes").push("B");
    expect(layers.getParallax("background")).toEqual({ x: 0.8, y: 0.8 });
    await engine.inject("scenes").close("B");
    expect(layers.getParallax("background")).toEqual({ x: 0.5, y: 0.5 });

    await engine.inject("scenes").replace("C");
    expect(layers.getParallax("background")).toEqual({ x: 0.3, y: 0.3 });
  });

  it("setter changes, end restores", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const engine = await boot(
      renderer("renderer:r", { background: { order: 1, parallax: { x: 0.3, y: 0.3 } } }),
    );
    const layers = engine.inject("layerManager");
    let setter: ((next: { x: number; y: number }) => void) | undefined;
    const A = defineScene("A", () => {
      setter = useLayerParallax("background", { x: 0.5, y: 0.5 });
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    expect(setter).toBeTypeOf("function");

    setter?.({ x: 0.7, y: 0.7 });
    expect(layers.getParallax("background")).toEqual({ x: 0.7, y: 0.7 });

    await engine.inject("scenes").replace("B");
    expect(layers.getParallax("background")).toEqual({ x: 0.3, y: 0.3 });
  });

  it("unknown layer keeps old scene", async () => {
    expect(Object.keys(rendererCore)).toContain("useLayerParallax");
    const declared = renderer("renderer:r", {
      background: { order: 1, parallax: { x: 0.3, y: 0.3 } },
    });
    const engine = await boot(declared);
    const layers = engine.inject("layerManager");
    const A = defineScene("A", () => {
      useLayerParallax("background", { x: 0.5, y: 0.5 });
    });
    const B = defineScene("B", () => {
      useLayerParallax("nope", { x: 0.1, y: 0.1 });
    });
    await runScenes(engine, [A, B], "A");

    let caught: unknown;
    try {
      await engine.inject("scenes").replace("B");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GwenError);
    if (!(caught instanceof GwenError)) return;
    expect(caught.code).toBe("RENDERER:UNKNOWN_LAYER");
    expect(caught.message).toContain('No registered renderer declares layer "nope".');
    expect(engine.inject("scenes").current).toBe("A");
    expect(layers.getParallax("background")).toEqual({ x: 0.5, y: 0.5 });
    // The old scene still ends cleanly: its exit restores the declared factor.
    await engine.stop();
    expect(declared.layers.background?.parallax).toEqual({ x: 0.3, y: 0.3 });
  });
});
