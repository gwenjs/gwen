/** @file `replace` leaves a keepAlive scene for good: `kept: false`, one cleanup, a fresh next entry. */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onExit } from "../../src/scene-entry.js";
import { onCleanup } from "../../src/index.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("keepAlive replace", () => {
  it("replace destroys a keepAlive scene", async () => {
    const engine = await boot();
    const exits: SceneExitInfo[] = [];
    let factories = 0;
    let cleanups = 0;
    const Town = defineScene(
      "Town",
      () => {
        factories++;
        onCleanup(() => void cleanups++);
        onExit((info) => void exits.push(info));
      },
      { keepAlive: true },
    );
    await startScenes(
      engine,
      manifestOf(
        Town,
        defineScene("House", () => {}),
      ),
      "Town",
    );
    const navigator = navigatorOf(engine);

    await navigator.replace("House");
    const left = { exits: [...exits], cleanups, kept: navigator.kept };
    await navigator.replace("Town");
    await engine.stop();

    expect({ left, factories, atStop: exits.slice(1) }).toEqual({
      left: { exits: [{ to: "House", kept: false }], cleanups: 1, kept: 0 },
      factories: 2,
      atStop: [{ to: null, kept: false }],
    });
  });
});
