/** @file A navigation to a scene with `onPreload` leaves no `scene:preload` listener behind. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onPreload } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("scene:preload listeners", () => {
  it("a navigation with onPreload leaves hookListeners at baseline", async () => {
    const engine = await boot();
    let preloads = 0;
    const Bare = defineScene("ListenBare", () => {});
    const Home = defineScene("ListenHome", () => {});
    const Preloading = defineScene("ListenPreload", () => {
      onPreload(() => void preloads++);
    });
    await startScenes(engine, manifestOf(Home, Bare, Preloading), "ListenHome");
    const navigator = navigatorOf(engine);
    // The first instance hooks `engine:stop` once; the baseline is taken after that.
    await navigator.replace("ListenBare");
    const baseline = engine.getStats().hookListeners;

    await navigator.replace("ListenPreload");

    expect({ preloads, listeners: engine.getStats().hookListeners }).toEqual({
      preloads: 1,
      listeners: baseline,
    });
  });
});
