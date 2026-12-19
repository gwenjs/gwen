/** @file A scene owns the viewports it writes: its end undoes them. Real engine, real scenes. */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { defineScene, onEnter } from "#gwen/scene";
import { RenderHostPlugin, useViewportManager } from "@gwenjs/renderer-core";
import { runScenes } from "./fixtures/scene-driver/index";

const MAIN = { x: 0, y: 0, width: 1, height: 1 };
const LEFT = { x: 0, y: 0, width: 0.5, height: 1 };
const RIGHT = { x: 0.5, y: 0, width: 0.5, height: 1 };
const noop = (): void => {};

const engines: GwenEngine[] = [];

afterEach(async () => {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A started engine with the render host (viewport `main`) and A entered; B and C are scenes too. */
async function enterA(a: () => void, b: () => void = noop): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.use(RenderHostPlugin());
  await engine.startExternal();
  const scenes = [defineScene("A", a), defineScene("B", b), defineScene("C", noop)];
  await runScenes(engine, scenes, "A");
  return engine;
}

const keysOf = (engine: GwenEngine): string[] => [
  ...engine.inject("viewportManager").getAll().keys(),
];

describe("scene-owned viewports", () => {
  it("next scene has only main", async () => {
    let seen: string[] = [];
    const engine = await enterA(
      () => useViewportManager().set("minimap", LEFT),
      // The factory runs while A still stands (a throw would keep A): B reads once A has ended.
      () => onEnter(() => void (seen = [...useViewportManager().getAll().keys()])),
    );
    const removed: string[] = [];
    engine.hooks.hook("viewport:remove", (payload) => void removed.push(payload.id));
    expect(keysOf(engine)).toEqual(["main", "minimap"]);

    await engine.inject("scenes").replace("B");

    expect(seen).toEqual(["main"]);
    expect(removed).toEqual(["minimap"]);
  });

  it("main region is restored", async () => {
    const engine = await enterA(() => useViewportManager().set("main", LEFT));
    expect(engine.inject("viewportManager").get("main")?.region).toEqual(LEFT);

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")?.region).toEqual(MAIN);
  });

  it("removed viewport comes back", async () => {
    const engine = await enterA(() => useViewportManager().remove("main"));
    expect(engine.inject("viewportManager").get("main")).toBeUndefined();

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")).toEqual({ id: "main", region: MAIN });
  });

  it("two writes restore the first region", async () => {
    const engine = await enterA(() => {
      useViewportManager().set("main", LEFT);
      useViewportManager().set("main", RIGHT);
    });
    expect(engine.inject("viewportManager").get("main")?.region).toEqual(RIGHT);

    await engine.inject("scenes").replace("B");

    expect(engine.inject("viewportManager").get("main")?.region).toEqual(MAIN);
  });

  it("re-entry and stop are clean", async () => {
    const engine = await enterA(() => useViewportManager().set("minimap", LEFT));
    const scenes = engine.inject("scenes");

    await scenes.replace("B");
    expect(keysOf(engine)).toEqual(["main"]);
    await scenes.replace("A");
    expect(keysOf(engine)).toEqual(["main", "minimap"]);
    await scenes.replace("B");
    expect(keysOf(engine)).toEqual(["main"]);
    await scenes.replace("A");

    await expect(engine.stop()).resolves.toBeUndefined();
  });

  it("next scene writes win over the scene that leaves", async () => {
    const write = (region: typeof LEFT) => (): void => {
      useViewportManager().set("main", region);
      useViewportManager().set("minimap", region);
    };
    // B's factory runs before A leaves: A's end must not undo what B wrote.
    const engine = await enterA(write(LEFT), write(RIGHT));
    const viewports = engine.inject("viewportManager");

    await engine.inject("scenes").replace("B");
    expect(viewports.get("main")?.region).toEqual(RIGHT);
    expect(viewports.get("minimap")?.region).toEqual(RIGHT);

    await engine.inject("scenes").replace("C");
    expect(viewports.get("main")?.region).toEqual(MAIN);
    expect(viewports.get("minimap")).toBeUndefined();
  });
});
