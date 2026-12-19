/** @file A modal covers the scenes below it before its `onEnter` runs. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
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

/** The scope a scene factory runs in. A missing one fails here, on an assertion. */
function scopeNow(): IGwenScope {
  const scope = getCurrentScope();
  expect(scope).not.toBeNull();
  if (scope === null) throw new Error("no scope while the factory runs");
  return scope;
}

/** A scene `name` that keeps its scope in `kept[name]`, and runs `enter` in its `onEnter`. */
function keeping(
  kept: Record<string, IGwenScope>,
  name: string,
  enter: () => void,
  overlay?: "modal" | "passthrough",
): SceneFactory {
  return defineScene(
    name,
    () => {
      kept[name] = scopeNow();
      onEnter(enter);
    },
    overlay === undefined ? {} : { overlay },
  );
}

/** The state of the kept scope `name`. */
const stateOf = (kept: Record<string, IGwenScope>, name: string): string | undefined =>
  kept[name]?.state;

describe("scene cover before onEnter", () => {
  it("a modal covers the base scene before its onEnter runs", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const seen: Array<string | undefined> = [];
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(kept, "Pause", () => void seen.push(stateOf(kept, "Level")), "modal"),
      ),
      "Level",
    );

    await navigatorOf(engine).push("Pause");

    expect({ inside: seen, after: stateOf(kept, "Level") }).toEqual({
      inside: ["covered"],
      after: "covered",
    });
  });

  it("a passthrough leaves the base active in its onEnter while a modal after it covers both", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const seen: Record<string, Array<string | undefined>> = { hud: [], pause: [], pauseHud: [] };
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(kept, "Hud", () => void seen.hud?.push(stateOf(kept, "Level")), "passthrough"),
        keeping(
          kept,
          "Pause",
          () => {
            seen.pause?.push(stateOf(kept, "Level"));
            seen.pauseHud?.push(stateOf(kept, "Hud"));
          },
          "modal",
        ),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("Hud");
    await navigator.push("Pause");

    expect(seen).toEqual({ hud: ["active"], pause: ["covered"], pauseHud: ["covered"] });
  });

  it("a modal whose onEnter throws gives the base back active with no overlay hold", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const seen: Array<string | undefined> = [];
    const failure = new Error("the modal cannot open");
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(
          kept,
          "Broken",
          () => {
            seen.push(stateOf(kept, "Level"));
            throw failure;
          },
          "modal",
        ),
      ),
      "Level",
    );

    const rejected = await rejectionOf(navigatorOf(engine).push("Broken"));

    expect({
      sameError: rejected === failure,
      inside: seen,
      after: stateOf(kept, "Level"),
      holds: [...engine.time.simulationHoldReasons],
    }).toEqual({ sameError: true, inside: ["covered"], after: "active", holds: [] });
  });

  it("a second modal covers the first before its onEnter runs", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const seen: Array<string | undefined> = [];
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(kept, "Pause", () => {}, "modal"),
        keeping(kept, "Settings", () => void seen.push(stateOf(kept, "Pause")), "modal"),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    await navigator.push("Settings");

    expect({ inside: seen, after: stateOf(kept, "Pause") }).toEqual({
      inside: ["covered"],
      after: "covered",
    });
  });

  it("a modal push runs onEnter covered, then scene:enter, then scene:stack", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const order: string[] = [];
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(kept, "Pause", () => void order.push(`onEnter ${stateOf(kept, "Level")}`), "modal"),
      ),
      "Level",
    );
    engine.hooks.hook("scene:enter", (name) => void order.push(`scene:enter ${name}`));
    engine.hooks.hook("scene:stack", (stack) => void order.push(`scene:stack ${stack.join(",")}`));

    await navigatorOf(engine).push("Pause");

    expect(order).toEqual(["onEnter covered", "scene:enter Pause", "scene:stack Level,Pause"]);
  });

  it("a second modal that throws gives the first back active and keeps the base covered with one overlay hold", async () => {
    const engine = await boot();
    const kept: Record<string, IGwenScope> = {};
    const seen: Array<string | undefined> = [];
    await startScenes(
      engine,
      manifestOf(
        keeping(kept, "Level", () => {}),
        keeping(kept, "Pause", () => {}, "modal"),
        keeping(
          kept,
          "Broken",
          () => {
            seen.push(stateOf(kept, "Pause"));
            throw new Error("the second modal cannot open");
          },
          "modal",
        ),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");

    const rejected = await rejectionOf(navigator.push("Broken"));

    expect({
      rejected: rejected instanceof Error,
      inside: seen,
      pause: stateOf(kept, "Pause"),
      level: stateOf(kept, "Level"),
      holds: [...engine.time.simulationHoldReasons],
    }).toEqual({
      rejected: true,
      inside: ["covered"],
      pause: "active",
      level: "covered",
      holds: ["overlay"],
    });
  });
});
