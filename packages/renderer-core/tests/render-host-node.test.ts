import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import { recorder, renderHost, rendererPlugin, surface } from "./helpers/render-host.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

describe("RenderHostPlugin without a document", () => {
  it("starts, registers the viewports and mounts nothing when there is no container and no document", async () => {
    expect(typeof document).toBe("undefined");
    const engine = await createEngine({ maxEntities: 32 });
    engines.push(engine);
    const reported: string[] = [];
    engine.errors.on((event) => reported.push(`${event.code}: ${event.message}`));
    const rec = recorder();
    await engine.use(renderHost());
    await engine.use(rendererPlugin(surface("renderer:one", 0, rec), false));
    await expect(engine.startExternal()).resolves.toBeUndefined();
    expect([...engine.inject("viewportManager").getAll().keys()]).toEqual(["main"]);
    expect(engine.inject("layerManager").has("renderer:one")).toBe(true);
    expect(rec.mounts).toBe(0);
    // A throw inside the `engine:init` hook does not reject `startExternal()`: the engine
    // reports it on the error bus and isolates the plugin. Neither may have happened.
    expect(reported).toEqual([]);
    expect(engine.isolated()).toEqual([]);
    expect(engine.state).toBe("running");
  });

  it("registers the configured viewports, or main, at install, before start", async () => {
    expect(typeof document).toBe("undefined");
    const defaults = await createEngine({ maxEntities: 32 });
    engines.push(defaults);
    await defaults.use(renderHost());
    const main = defaults.inject("viewportManager");
    expect([...main.getAll().keys()]).toEqual(["main"]);
    expect(main.get("main")?.region).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(defaults.state).toBe("idle");

    const viewports = {
      p1: { x: 0, y: 0, width: 0.5, height: 1 },
      p2: { x: 0.5, y: 0, width: 0.5, height: 1 },
    };
    const configured = await createEngine({ maxEntities: 32 });
    engines.push(configured);
    await configured.use(renderHost({ viewports }));
    const manager = configured.inject("viewportManager");
    expect([...manager.getAll().keys()]).toEqual(["p1", "p2"]);
    expect(manager.get("p1")?.region).toEqual(viewports.p1);
    expect(manager.get("p2")?.region).toEqual(viewports.p2);
    expect(configured.state).toBe("idle");
  });
});
