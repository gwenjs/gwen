/** @file Overlay scenes that fail: an `onEnter` that throws, and `replace` to an overlay. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneName } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

describe("overlay scenes that fail", () => {
  it("a throwing modal is removed, frees the hold and lets the next push emit", async () => {
    const engine = await boot();
    const stacks: GwenSceneName[][] = [];
    engine.hooks.hook("scene:stack", (stack) => {
      stacks.push([...stack]);
    });
    const level = { updates: 0 };
    const failure = new Error("the modal cannot open");
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {
          useHook("engine:update", () => {
            level.updates++;
          });
        }),
        defineScene(
          "Broken",
          () => {
            onEnter(() => {
              throw failure;
            });
          },
          { overlay: "modal" },
        ),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    const rejected = await rejectionOf(navigator.push("Broken"));
    await frames(engine, 5);
    const afterFailure = {
      sameError: rejected === failure,
      holds: [...engine.time.simulationHoldReasons],
      stack: navigator.stack,
      updates: level.updates,
      emitted: stacks.length,
    };
    await navigator.push("Pause");

    expect({ afterFailure, stacks }).toEqual({
      afterFailure: {
        sameError: true,
        holds: [],
        stack: ["Level"],
        updates: 5,
        emitted: 0,
      },
      stacks: [["Level", "Pause"]],
    });
  });

  it("replace to an overlay rejects with SCENE_REPLACE_OVERLAY", async () => {
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    const rejected = await rejectionOf(navigator.replace("Pause"));

    expect({ rejected, stack: navigator.stack }).toMatchObject({
      rejected: {
        code: CoreErrorCodes.SCENE_REPLACE_OVERLAY,
        message: expect.stringContaining('"Pause" is an overlay. Open it with push().'),
      },
      stack: ["Level"],
    });
  });
});
