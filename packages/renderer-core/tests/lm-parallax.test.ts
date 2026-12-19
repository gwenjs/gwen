import { describe, expect, it } from "vitest";
import { RENDERER_CONTRACT_VERSION } from "@gwenjs/schema";
import type { LayerDef, RendererService } from "@gwenjs/schema";
import { LayerManager } from "../src/layer-manager.js";

function renderer(name: string, layers: Record<string, LayerDef>): RendererService {
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers,
    mount() {},
    unmount() {},
    resize() {},
    getLayerElement() {
      throw new Error("the manager is not bound to a root in this test");
    },
  };
}

describe("LayerManager.getParallax", () => {
  it("getParallax returns current factor", () => {
    const manager = new LayerManager();
    expect("getParallax" in manager).toBe(true);
    manager.register(
      renderer("renderer:a", {
        game: { order: 1, parallax: { x: 0.3, y: 0.4 } },
        plain: { order: 2 },
        both: { order: 3, parallax: { x: 0.1, y: 0.1 } },
      }),
    );
    manager.register(renderer("renderer:b", { both: { order: 3, parallax: { x: 0.9, y: 0.9 } } }));

    expect(manager.getParallax("game")).toEqual({ x: 0.3, y: 0.4 });
    manager.setParallax("game", { x: 0.5, y: 0.5 });
    expect(manager.getParallax("game")).toEqual({ x: 0.5, y: 0.5 });
    expect(manager.getParallax("plain")).toEqual({ x: 1, y: 1 });
    expect(manager.getParallax("nope")).toBeUndefined();
    expect(manager.getParallax("both")).toEqual({ x: 0.1, y: 0.1 });

    const copy = manager.getParallax("game");
    expect(copy).not.toBe(manager.getParallax("game"));
    if (copy !== undefined) copy.x = 99;
    expect(manager.getParallax("game")).toEqual({ x: 0.5, y: 0.5 });
  });
});
