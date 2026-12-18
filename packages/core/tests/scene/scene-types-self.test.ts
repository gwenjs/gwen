/** @file The `onEnter` taken from the factory argument runs on a real engine. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("onEnter from the factory argument", () => {
  it("onEnter from the factory argument gets the params of replace", async () => {
    const received: unknown[] = [];
    let error: unknown;
    try {
      const engine = await boot();
      await startScenes(
        engine,
        manifestOf(
          defineScene("Menu", () => {}),
          defineScene("Level", ({ onEnter }) =>
            onEnter((params) => {
              received.push(params);
            }),
          ),
        ),
        "Menu",
      );
      await navigatorOf(engine).replace("Level", { index: 3 });
    } catch (caught) {
      error = caught;
    }

    expect({ received, error }).toEqual({ received: [{ index: 3 }], error: undefined });
  });
});
