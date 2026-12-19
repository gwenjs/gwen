import { describe, expect, it } from "vitest";
import type { LayerDef, RendererService } from "@gwenjs/schema";
import { recorder, surface } from "./helpers/render-host.js";
import { LayerManager } from "../src/layer-manager.js";

/** A layers renderer that declares `layers` and draws nothing (never mounted). */
const renderer = (name: string, layers: Record<string, LayerDef>): RendererService => ({
  ...surface(name, 1, recorder()),
  kind: "layers",
  layers,
});

describe("LayerManager.getParallax", () => {
  it("getParallax returns current factor", () => {
    const manager = new LayerManager();
    expect("getParallax" in manager).toBe(true);
    const a = { game: { order: 1, parallax: { x: 0.3, y: 0.4 } }, plain: { order: 2 } };
    manager.register(
      renderer("renderer:a", { ...a, both: { order: 3, parallax: { x: 0.1, y: 0.1 } } }),
    );
    manager.register(renderer("renderer:b", { both: { order: 3, parallax: { x: 0.9, y: 0.9 } } }));

    expect(manager.getParallax("game")).toEqual({ x: 0.3, y: 0.4 });
    manager.setParallax("game", { x: 0.5, y: 0.5 });
    expect(manager.getParallax("game")).toEqual({ x: 0.5, y: 0.5 });
    expect(manager.getParallax("plain")).toEqual({ x: 1, y: 1 });
    expect(manager.getParallax("nope")).toBeUndefined();
    expect(manager.getParallax("both")).toEqual({ x: 0.1, y: 0.1 });
    const copy = manager.getParallax("game");
    if (copy !== undefined) copy.x = 99;
    expect(manager.getParallax("game")).toEqual({ x: 0.5, y: 0.5 });
  });
});
