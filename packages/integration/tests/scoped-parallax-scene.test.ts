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

const at = (n: number): { x: number; y: number } => ({ x: n, y: n });
const noop = (): void => {};

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A renderer that declares `layers` and draws nothing. */
const renderer = (name: string, layers: Record<string, LayerDef>): RendererService => ({
  name,
  contractVersion: RENDERER_CONTRACT_VERSION,
  layers,
  mount() {},
  unmount() {},
  resize() {},
  getLayerElement() {
    throw new Error("the host is not bound to a root in this test");
  },
});

/**
 * A started engine with the render host and `services` registered (by default one renderer that
 * declares `background` at 0.3) and the scenes `scenes` by name, A entered. `overlay` names a modal scene.
 */
async function boot(
  scenes: Record<string, () => void>,
  services: RendererService[] = [
    renderer("renderer:r", { background: { order: 1, parallax: at(0.3) } }),
  ],
  overlay = "",
): Promise<GwenEngine> {
  expect(Object.keys(rendererCore)).toContain("useLayerParallax");
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  for (const service of services) engine.inject("layerManager").register(service);
  await engine.startExternal();
  const defined = Object.entries(scenes).map(([name, factory]) =>
    defineScene(name, factory, name === overlay ? { overlay: "modal" } : undefined),
  );
  await runScenes(engine, defined, "A");
  return engine;
}

const background = (engine: GwenEngine): { x: number; y: number } | undefined =>
  engine.inject("layerManager").getParallax("background");

describe("scene-owned layer parallax", () => {
  it("returns to declared or 1,1", async () => {
    const first = renderer("renderer:first", {
      background: { order: 1, parallax: at(0.3) },
      plain: { order: 2 },
      shared: { order: 3, parallax: at(0.2) },
    });
    const second = renderer("renderer:second", { shared: { order: 3, parallax: at(0.9) } });
    const engine = await boot(
      {
        A: () => {
          useLayerParallax("background", at(0.5));
          useLayerParallax("plain", at(0.5));
          useLayerParallax("shared", at(0.6));
        },
        B: noop,
      },
      [first, second],
    );
    expect(background(engine)).toEqual(at(0.5));

    await engine.inject("scenes").replace("B");

    expect(background(engine)).toEqual(at(0.3));
    expect(engine.inject("layerManager").getParallax("plain")).toEqual(at(1));
    // The first declaring renderer gives the value; the restore writes it to every declarer.
    expect(first.layers.shared?.parallax).toEqual(at(0.2));
    expect(second.layers.shared?.parallax).toEqual(at(0.2));
  });

  it("nested scopes restore one level", async () => {
    const engine = await boot(
      {
        A: () => void useLayerParallax("background", at(0.5)),
        B: () => void useLayerParallax("background", at(0.8)),
        C: noop,
      },
      undefined,
      "B",
    );
    expect(background(engine)).toEqual(at(0.5));
    const scenes = engine.inject("scenes");

    await scenes.push("B");
    expect(background(engine)).toEqual(at(0.8));
    await scenes.close("B");
    expect(background(engine)).toEqual(at(0.5));

    await scenes.replace("C");
    expect(background(engine)).toEqual(at(0.3));
  });

  it("setter changes, end restores", async () => {
    let setter: ((next: { x: number; y: number }) => void) | undefined;
    const engine = await boot({
      A: () => void (setter = useLayerParallax("background", at(0.5))),
      B: noop,
    });
    expect(setter).toBeTypeOf("function");

    setter?.(at(0.7));
    expect(background(engine)).toEqual(at(0.7));

    await engine.inject("scenes").replace("B");
    expect(background(engine)).toEqual(at(0.3));
  });

  it("unknown layer keeps old scene", async () => {
    const declared = renderer("renderer:r", { background: { order: 1, parallax: at(0.3) } });
    const engine = await boot(
      {
        A: () => void useLayerParallax("background", at(0.5)),
        B: () => void useLayerParallax("nope", at(0.1)),
      },
      [declared],
    );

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
    expect(background(engine)).toEqual(at(0.5));
    // The old scene still ends cleanly: its exit restores the declared factor.
    await engine.stop();
    expect(declared.layers.background?.parallax).toEqual(at(0.3));
  });

  it("next scene writes win over the scene that leaves", async () => {
    // B's factory runs before A leaves: A's end must not undo what B wrote.
    const engine = await boot({
      A: () => void useLayerParallax("background", at(0.5)),
      B: () => void useLayerParallax("background", at(0.8)),
      C: noop,
    });

    await engine.inject("scenes").replace("B");
    expect(background(engine)).toEqual(at(0.8));

    await engine.inject("scenes").replace("C");
    expect(background(engine)).toEqual(at(0.3));
  });
});
