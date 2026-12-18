/**
 * @file Dev hot swap of a scene on an engine started with `startScenes`: the live instance is
 * rebuilt by the scene runtime, under the hold `hmr`, through `sceneRuntimeOf(engine).hotReplace`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneEnterInfo } from "@gwenjs/schema";

import * as bootstrap from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** The count `next` rebuilt or dropped on `engine`, through the dev driver of the runtime. */
function hotReplace(engine: GwenEngine, next: SceneFactory): Promise<number> {
  expect("sceneRuntimeOf" in bootstrap).toBe(true);
  return bootstrap.sceneRuntimeOf(engine).hotReplace(next);
}

/** A macrotask: a request asked before it has started to run. */
const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe.runIf(__GWEN_DEV__)("scene hot swap", () => {
  it("swap under a modal holds hmr each frame", async () => {
    const engine = await boot();
    const log: string[] = [];
    const level = { updates: 0 };
    const Level = defineScene("Level", () => {
      useHook("engine:update", () => {
        level.updates++;
      });
    });
    const menu = (tag: string, wait?: Promise<void>): SceneFactory =>
      defineScene(
        "Menu",
        () => {
          onEnter(async () => {
            log.push(tag);
            await wait;
          });
        },
        { overlay: "modal" },
      );
    await bootstrap.startScenes(engine, manifestOf(Level, menu("v1")), "Level");
    await navigatorOf(engine).push("Menu");
    const opened = gate();

    const swap = hotReplace(engine, menu("v2", opened.promise));
    await tick();
    const held: boolean[] = [];
    for (let frame = 0; frame < 3; frame++) {
      await engine.advance(1 / 60);
      held.push(engine.time.simulationHoldReasons.includes("hmr"));
    }
    opened.open();
    const count = await swap;

    expect({
      count,
      held,
      ticks: level.updates,
      log,
      reasons: [...engine.time.simulationHoldReasons],
      stack: navigatorOf(engine).stack,
    }).toEqual({
      count: 1,
      held: [true, true, true],
      ticks: 0,
      log: ["v1", "v2"],
      reasons: ["overlay"],
      stack: ["Level", "Menu"],
    });
  });

  it("swap while asleep drops it, back enters new code", async () => {
    const engine = await boot();
    const enters: string[] = [];
    const town = (tag: string): SceneFactory =>
      defineScene(
        "Town",
        () => {
          onEnter((_params, info) => {
            enters.push(`${tag}:${info?.fresh === true ? "fresh" : "woken"}`);
          });
        },
        { keepAlive: true },
      );
    await bootstrap.startScenes(engine, manifestOf(town("v1"), ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    await navigator.push("House");
    const asleep = navigator.kept;

    const count = await hotReplace(engine, town("v2"));
    const dropped = navigator.kept;
    await navigator.back();

    expect({ asleep, count, dropped, enters, current: navigator.current }).toEqual({
      asleep: 1,
      count: 1,
      dropped: 0,
      enters: ["v1:fresh", "v2:fresh"],
      current: "Town",
    });
  });

  it("swap during a navigation runs after it", async () => {
    const engine = await boot();
    const log: string[] = [];
    const Town = defineScene("Town", () => {
      onExit(() => {
        log.push("town:v1:exit");
      });
    });
    const entered = gate();
    const House = defineScene("House", () => {
      onEnter(async () => {
        log.push("house:v1:enter:start");
        await entered.promise;
        log.push("house:v1:enter:end");
      });
      onExit(() => {
        log.push("house:v1:exit");
      });
    });
    const House2 = defineScene("House", () => {
      onEnter(() => {
        log.push("house:v2:enter");
      });
    });
    await bootstrap.startScenes(engine, manifestOf(Town, House), "Town");

    const moved = navigatorOf(engine).replace("House");
    await tick();
    const swap = hotReplace(engine, House2);
    await tick();
    entered.open();
    await moved;
    const count = await swap;

    expect({ log, count }).toEqual({
      log: [
        "town:v1:exit",
        "house:v1:enter:start",
        "house:v1:enter:end",
        "house:v1:exit",
        "house:v2:enter",
      ],
      count: 1,
    });
  });

  it("rebuilt instance gets the old params and info", async () => {
    const engine = await boot();
    const seen: { tag: string; params: unknown; info: SceneEnterInfo | undefined }[] = [];
    const level = (tag: string): SceneFactory =>
      defineScene("Level", () => {
        onEnter((params, info) => {
          seen.push({ tag, params, info });
        });
      });
    await bootstrap.startScenes(engine, manifestOf(level("v1")), undefined);
    await navigatorOf(engine).replace("Level", { n: 3 });

    const count = await hotReplace(engine, level("v2"));

    expect({ count, last: seen[seen.length - 1] }).toEqual({
      count: 1,
      last: { tag: "v2", params: { n: 3 }, info: { from: "Level", fresh: true } },
    });
  });
});
