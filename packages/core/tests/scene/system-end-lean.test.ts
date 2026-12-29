/** @file The one-scene start (`__GWEN_SCENE_NAV__` off) ends every system it made. The flag is read at load: each test reloads. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A lean engine whose main scene uses `Wind` twice: the second one has a name in use. */
async function startWinds(fail?: "cleanup" | "enter" | "factory") {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const scenes = await import("../../src/scene-entry.js");
  const systems = await import("../../src/system/index.js");
  const hooks = await import("../../src/hooks/index.js");
  const engine = await node.createEngine({ maxEntities: 64 });
  engines.push(engine);
  await engine.startExternal();
  const heard: string[] = [];
  const ended: string[] = [];
  const bus: string[] = [];
  engine.errors.on((event) => {
    if (event.message.includes("teardown")) bus.push(event.message);
  });
  const Wind = systems.defineSystem("Wind", (who: string) => {
    systems.onUpdate(() => void heard.push(who));
    hooks.useHook("engine:stop", () => void ended.push(`stop ${who}`));
    hooks.onCleanup(() => {
      ended.push(`clean ${who}`);
      if (fail === "cleanup") throw new Error("boom");
    });
  });
  const boom = () => {
    throw new Error("no meadow");
  };
  const Main = scenes.defineScene("Meadow", () => {
    scenes.useSystem(Wind("a"));
    scenes.useSystem(Wind("b"));
    if (fail === "factory") boom();
    if (fail === "enter") scenes.onEnter(boom);
  });
  const started = await bootstrap
    .startScenes(engine, (registry) => registry.register(Main), "Meadow")
    .then(
      () => "started",
      (error: unknown) => (error instanceof Error ? error.message : error),
    );
  return { engine, heard, ended, bus, started };
}

describe("a system of a lean scene", () => {
  it("lean stop", async () => {
    const { engine, ended } = await startWinds();
    // A listener that throws cuts the rest of `engine:stop`: every system still ends.
    engine.hooks.hook("engine:stop", () => {
      throw new Error("listener");
    });

    await engine.stop();

    expect([...ended].sort()).toEqual(["clean a", "clean b", "stop a", "stop b"]);
    expect(ended.indexOf("stop b")).toBeLessThan(ended.indexOf("clean b"));
  });

  it("lean stop, throwing cleanup", async () => {
    const { engine, bus, ended } = await startWinds("cleanup");

    await engine.stop();

    expect({ bus, cleaned: ended.filter((line) => line.startsWith("clean")).sort() }).toEqual({
      bus: ["[Wind] teardown threw: boom", "[Wind] teardown threw: boom"],
      cleaned: ["clean a", "clean b"],
    });
  });

  it("lean failed onEnter", async () => {
    const { engine, ended, heard, started } = await startWinds("enter");

    await engine.advance(1 / 60);

    expect({ started, heard, ended: [...ended].sort() }).toEqual({
      started: "no meadow",
      heard: [],
      ended: ["clean a", "clean b"],
    });
  });

  it("lean throwing factory", async () => {
    const { engine, ended, heard, started } = await startWinds("factory");

    await engine.advance(1 / 60);

    expect({ started, heard, ended: [...ended].sort() }).toEqual({
      started: "no meadow",
      heard: [],
      ended: ["clean a", "clean b"],
    });
  });
});
