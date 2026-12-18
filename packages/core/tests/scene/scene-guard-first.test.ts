/** @file The guard of the first scene and its preload, through `startScenes`. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneGuard } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onPreload } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** A started engine with its first scene `main`; `fired` lists each `scene:preload` as `from>to`. */
async function started(main: string, guard?: SceneGuard) {
  const engine = await boot();
  const fired: string[] = [];
  engine.hooks.hook("scene:preload", (event) => void fired.push(`${event.from}>${event.to}`));
  const scene = (name: string, canEnter?: SceneGuard) =>
    defineScene(name, () => onPreload(() => {}), canEnter && { canEnter });
  await startScenes(engine, manifestOf(scene(main, guard), scene("Login")), main);
  return { current: navigatorOf(engine).current, fired };
}

describe("the guarded first scene", () => {
  it("a redirected first scene preloads the target only", async () => {
    const redirected = await started("Gate", () => ({ kind: "redirect", scene: "Login" }));
    const denied = await started("Locked", () => ({ kind: "deny", message: "closed" }));

    expect({ redirected, denied }).toEqual({
      redirected: { current: "Login", fired: ["null>Login"] },
      denied: { current: null, fired: [] },
    });
  });
});
