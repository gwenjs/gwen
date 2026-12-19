/** @file A scene owns the viewports it writes: its end undoes them. Real engine, real scenes. */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { defineScene, onEnter } from "#gwen/scene";
import * as rendererCore from "@gwenjs/renderer-core";
import { RenderHostPlugin, useViewportManager } from "@gwenjs/renderer-core";
import { runScenes } from "./fixtures/scene-driver/index";

const MAIN = { x: 0, y: 0, width: 1, height: 1 };
const LEFT = { x: 0, y: 0, width: 0.5, height: 1 };
const RIGHT = { x: 0.5, y: 0, width: 0.5, height: 1 };

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A started engine with the render host (viewport `main`), stopped after the test. */
async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.startExternal();
  return engine;
}

/** The ids of every `viewport:remove` of `engine`. */
function removals(engine: GwenEngine): string[] {
  const ids: string[] = [];
  engine.hooks.hook("viewport:remove", (payload) => void ids.push(payload.id));
  return ids;
}

describe("scene-owned viewports", () => {
  it("next scene has only main", async () => {
    expect(Object.keys(rendererCore)).toContain("useViewportManager");
    const engine = await boot();
    const removed = removals(engine);
    let seen: string[] = [];
    const A = defineScene("A", () => {
      useViewportManager().set("minimap", LEFT);
    });
    const B = defineScene("B", () => {
      // The factory runs while A still stands (a throw would keep A): B reads once A has ended.
      onEnter(() => {
        seen = [...useViewportManager().getAll().keys()];
      });
    });
    await runScenes(engine, [A, B], "A");
    expect([...engine.inject("viewportManager").getAll().keys()]).toEqual(["main", "minimap"]);

    await engine.inject("scenes").replace("B");

    expect(seen).toEqual(["main"]);
    expect(removed).toEqual(["minimap"]);
  });

  it("main region is restored", async () => {
    const engine = await boot();
    const A = defineScene("A", () => {
      useViewportManager().set("main", LEFT);
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    expect(engine.inject("viewportManager").get("main")?.region).toEqual(LEFT);

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")?.region).toEqual(MAIN);
  });

  it("removed viewport comes back", async () => {
    const engine = await boot();
    const A = defineScene("A", () => {
      useViewportManager().remove("main");
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    expect(engine.inject("viewportManager").get("main")).toBeUndefined();

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")).toEqual({ id: "main", region: MAIN });
  });

  it("two writes restore the first region", async () => {
    const engine = await boot();
    const A = defineScene("A", () => {
      const viewports = useViewportManager();
      viewports.set("main", LEFT);
      viewports.set("main", RIGHT);
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    expect(engine.inject("viewportManager").get("main")?.region).toEqual(RIGHT);

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")?.region).toEqual(MAIN);
  });

  it("re-entry and stop are clean", async () => {
    const engine = await boot();
    const A = defineScene("A", () => {
      useViewportManager().set("minimap", LEFT);
    });
    const B = defineScene("B", () => {});
    await runScenes(engine, [A, B], "A");
    const keys = (): string[] => [...engine.inject("viewportManager").getAll().keys()];

    await engine.inject("scenes").replace("B");
    expect(keys()).toEqual(["main"]);
    await engine.inject("scenes").replace("A");
    expect(keys()).toEqual(["main", "minimap"]);
    await engine.inject("scenes").replace("B");
    expect(keys()).toEqual(["main"]);
    await engine.inject("scenes").replace("A");

    await expect(engine.stop()).resolves.toBeUndefined();
  });
});
