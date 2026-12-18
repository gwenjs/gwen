/** @file With two scenes awake, each handler runs with its own scene current. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";

import { startScenes } from "../../src/bootstrap.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("scene cover track", () => {
  it("each handler reads its own scene with two awake, restored after a throw", async () => {
    const engine = await boot();
    const reads: { level: unknown[]; hud: unknown[]; plain: unknown[] } = {
      level: [],
      hud: [],
      plain: [],
    };
    const reported: string[] = [];
    engine.errors.on((event) => reported.push(event.message));
    const LevelSystem = defineSystem("TrackLevelSystem", () => {
      onUpdate(() => {
        reads.level.push(getCurrentScope()?.scene ?? null);
        throw new Error("level handler failed");
      });
    });
    const HudSystem = defineSystem("TrackHudSystem", () => {
      onUpdate(() => {
        reads.hud.push(getCurrentScope()?.scene ?? null);
      });
    });
    const Level = defineScene("Level", () => {
      useSystem(LevelSystem());
    });
    const Hud = defineScene(
      "Hud",
      () => {
        useSystem(HudSystem());
      },
      { overlay: "passthrough" },
    );
    // Level starts alone and registers its handler. Hud is pushed afterwards.
    await startScenes(engine, manifestOf(Level, Hud), "Level");
    await navigatorOf(engine).push("Hud");
    // Registered after both scenes started: it runs after the throwing Level handler.
    engine.hooks.hook("engine:update", () => {
      reads.plain.push(getCurrentScope()?.scene ?? null);
    });

    await engine.advance(1 / 60);

    expect({ reads, reported: reported.length > 0 }).toEqual({
      reads: { level: ["Level"], hud: ["Hud"], plain: [null] },
      reported: true,
    });
  });
});
