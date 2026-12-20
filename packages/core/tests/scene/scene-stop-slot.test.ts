/**
 * @file Scene shutdown does not ride the `engine:stop` listener list: a listener added before
 * `startScenes` that throws, or reads state, cannot skip or outrun an `onExit`.
 * Real engines, through `startScenes`, `engine.inject("scenes")` and `engine.stop()`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onExit } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("engine:stop and scene exits", () => {
  it("a throwing engine:stop listener added before startScenes does not skip onExit", async () => {
    const engine = await boot();
    engine.hooks.hook("engine:stop", () => {
      throw new Error("early stop listener");
    });
    const exits: SceneExitInfo[] = [];
    const Town = defineScene("Town", () => {
      onExit((info) => void exits.push(info));
    });
    await startScenes(engine, manifestOf(Town), "Town");

    await engine.stop();

    expect(exits).toEqual([{ to: null, kept: false }]);
  });

  it("with an overlay open both onExit run on stop, top first, despite a throwing listener", async () => {
    const engine = await boot();
    engine.hooks.hook("engine:stop", () => {
      throw new Error("early stop listener");
    });
    const log: string[] = [];
    const Town = defineScene("Town", () => {
      onExit(() => void log.push("Town:exit"));
    });
    const Pause = defineScene(
      "Pause",
      () => {
        onExit(() => void log.push("Pause:exit"));
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(Town, Pause), "Town");
    await navigatorOf(engine).push("Pause");

    await engine.stop();

    expect(log).toEqual(["Pause:exit", "Town:exit"]);
  });

  it("an engine:stop listener added before startScenes sees onExit already run", async () => {
    const engine = await boot();
    const log: SceneExitInfo[] = [];
    let seen = -1;
    engine.hooks.hook("engine:stop", () => {
      seen = log.length;
    });
    const Town = defineScene("Town", () => {
      onExit((info) => void log.push(info));
    });
    await startScenes(engine, manifestOf(Town), "Town");

    await engine.stop();

    expect({ seen, log }).toEqual({ seen: 1, log: [{ to: null, kept: false }] });
  });

  it.runIf(__GWEN_DEV__)("startScenes adds no engine:stop listener", async () => {
    const engine = await boot();
    const intro = engine.tryInject("introspection");
    expect(intro).toBeDefined();
    const listeners = (): number =>
      intro?.hooks().find((row) => row.name === "engine:stop")?.count ?? 0;
    const before = listeners();
    const Town = defineScene("Town", () => {});

    await startScenes(engine, manifestOf(Town), "Town");

    expect({ before, after: listeners() }).toEqual({ before, after: before });
  });
});
