/** @file `kind` of `scene:preload` with a scene flag off. The flags are read at load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** The runtime as it loads with `flag` off. */
async function load(flag: "__GWEN_SCENE_NAV__" | "__GWEN_SCENE_STACK__") {
  vi.stubGlobal(flag, false);
  vi.resetModules();
  const { startScenes } = await import("../src/bootstrap.js");
  const { createEngine } = await import("../src/node.js");
  const { defineScene } = await import("../src/scene-entry.js");
  /** An engine that records each `scene:preload` as `[to, kind]`. */
  const boot = async () => {
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    const seen: [string, string][] = [];
    engine.hooks.hook("scene:preload", (event) => void seen.push([event.to, event.kind]));
    return { engine, seen };
  };
  return { startScenes, defineScene, boot };
}

describe("the kind of scene:preload with a scene flag off", () => {
  it("the lean start loads as scene", async () => {
    const { startScenes, defineScene, boot } = await load("__GWEN_SCENE_NAV__");
    const Plain = defineScene("Plain", () => {});
    const Over = defineScene("Over", () => {}, { overlay: "passthrough" });
    const plain = await boot();
    const over = await boot();

    await startScenes(plain.engine, (registry) => registry.register(Plain), "Plain");
    await startScenes(over.engine, (registry) => registry.register(Over), "Over");

    expect([...plain.seen, ...over.seen]).toEqual([
      ["Plain", "scene"],
      ["Over", "scene"],
    ]);
  });

  it("a push with the stack off loads as scene", async () => {
    const { startScenes, defineScene, boot } = await load("__GWEN_SCENE_STACK__");
    const Menu = defineScene("Menu", () => {});
    const Shop = defineScene("Shop", () => {});
    const { engine, seen } = await boot();
    await startScenes(
      engine,
      (registry) => {
        registry.register(Menu);
        registry.register(Shop);
      },
      "Menu",
    );

    await engine.inject("scenes").push("Shop");

    expect(seen).toEqual([
      ["Menu", "scene"],
      ["Shop", "scene"],
    ]);
  });
});
