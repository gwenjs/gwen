/**
 * @file Dev hot swap of a scene whose new code breaks: the swap rejects with the error, the engine
 * lives, the entry keeps no instance, and the next good save enters it again.
 */

import { afterEach, describe, expect, it } from "vitest";

import * as bootstrap from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** The count `next` rebuilt or dropped on `engine`, through the dev driver of the runtime. */
function hotReplace(engine: GwenEngine, next: SceneFactory): Promise<number> {
  expect("sceneRuntimeOf" in bootstrap).toBe(true);
  return bootstrap.sceneRuntimeOf(engine).hotReplace(next);
}

describe.runIf(__GWEN_DEV__)("scene hot swap, broken save", () => {
  it("broken save rejects, next good save recovers", async () => {
    const engine = await boot();
    const log: string[] = [];
    const Level = defineScene("Level", () => {
      onEnter(() => {
        log.push("v1");
      });
    });
    await bootstrap.startScenes(engine, manifestOf(Level), undefined);
    const navigator = navigatorOf(engine);
    await navigator.replace("Level", { n: 3 });
    const failures: { scene: string; error: unknown }[] = [];
    engine.hooks.hook("scene:error", (payload) => void failures.push(payload));
    const typo = new Error("typo in the scene");
    const broken = defineScene("Level", () => {
      throw typo;
    });

    const rejection = await rejectionOf(hotReplace(engine, broken));
    const afterBroken = {
      rejection: rejection === typo,
      failures: failures.map((failure) => [failure.scene, failure.error === typo]),
      alive: engine.state !== "stopping" && engine.state !== "stopped",
      reasons: [...engine.time.simulationHoldReasons],
    };
    const good = defineScene("Level", () => {
      onEnter(() => {
        log.push("v3");
      });
    });
    const count = await hotReplace(engine, good);

    expect({
      afterBroken,
      count,
      current: navigator.current,
      stack: navigator.stack.length,
      log,
    }).toEqual({
      afterBroken: {
        rejection: true,
        failures: [["Level", true]],
        alive: true,
        reasons: [],
      },
      count: 1,
      current: "Level",
      stack: 1,
      log: ["v1", "v3"],
    });
  });

  it("broken overlay save destroys the overlay", async () => {
    const engine = await boot();
    const Level = defineScene("Level", () => {});
    const menu = (broken: Error | null, cleaned: string[]): SceneFactory =>
      defineScene(
        "Menu",
        () => {
          onCleanup(() => {
            cleaned.push(broken === null ? "v1" : "v2");
          });
          onEnter(() => {
            if (broken !== null) throw broken;
          });
        },
        { overlay: "modal" },
      );
    const cleaned: string[] = [];
    await bootstrap.startScenes(engine, manifestOf(Level, menu(null, cleaned)), "Level");
    const navigator = navigatorOf(engine);
    await navigator.push("Menu");
    const typo = new Error("typo in the overlay");

    const rejection = await rejectionOf(hotReplace(engine, menu(typo, cleaned)));

    expect({
      rejection: rejection === typo,
      stack: navigator.stack,
      cleaned,
      reasons: [...engine.time.simulationHoldReasons],
    }).toEqual({
      rejection: true,
      stack: ["Level"],
      cleaned: ["v1", "v2"],
      reasons: [],
    });
  });
});
