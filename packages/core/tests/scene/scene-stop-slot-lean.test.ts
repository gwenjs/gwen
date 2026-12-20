/** @file The lean runtime (`__GWEN_SCENE_NAV__` off) runs every `onExit` at stop, whatever an earlier `engine:stop` listener does. The flag is read at load: the test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

describe("lean scene stop", () => {
  it("lean runtime: a throwing engine:stop listener does not skip onExit", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const { startScenes } = await import("../../src/bootstrap.js");
    const { createEngine } = await import("../../src/node.js");
    const { defineScene, onExit } = await import("../../src/scene-entry.js");
    const engine = await createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    engine.hooks.hook("engine:stop", () => {
      throw new Error("early stop listener");
    });
    const exits: unknown[] = [];
    const Main = defineScene("Main", () => {
      onExit((info) => void exits.push(info));
    });
    await startScenes(engine, (registry) => registry.register(Main), "Main");

    await engine.stop();

    expect(exits).toEqual([{ to: null, kept: false }]);
  });
});
