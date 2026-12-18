/** @file The guard of the first scene and its preload, through `startScenes`. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter, onPreload } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("the guarded first scene", () => {
  it("a redirected first scene preloads the target only", async () => {
    const entered: string[] = [];
    const named = (name: string, options?: Parameters<typeof defineScene>[2]) =>
      defineScene(
        name,
        () => {
          onPreload(() => {});
          onEnter(() => {
            entered.push(name);
          });
        },
        options,
      );
    const preloaded = async (engine: Awaited<ReturnType<typeof boot>>) => {
      const fired: string[] = [];
      engine.hooks.hook("scene:preload", (event) => {
        fired.push(`${event.from}>${event.to}`);
      });
      return fired;
    };

    const redirected = await boot();
    const redirectedFired = await preloaded(redirected);
    await startScenes(
      redirected,
      manifestOf(
        named("Gate", { canEnter: () => ({ kind: "redirect", scene: "Login" }) }),
        named("Login"),
      ),
      "Gate",
    );

    const denied = await boot();
    const deniedFired = await preloaded(denied);
    await startScenes(
      denied,
      manifestOf(named("Locked", { canEnter: () => ({ kind: "deny", message: "closed" }) })),
      "Locked",
    );

    expect({
      redirectedFired,
      redirectedCurrent: navigatorOf(redirected).current,
      deniedFired,
      deniedCurrent: navigatorOf(denied).current,
      entered,
    }).toEqual({
      redirectedFired: ["null>Login"],
      redirectedCurrent: "Login",
      deniedFired: [],
      deniedCurrent: null,
      entered: ["Login"],
    });
  });
});
