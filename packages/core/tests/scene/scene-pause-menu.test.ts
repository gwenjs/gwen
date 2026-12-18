/** @file The 2-file pause menu of plan 3.5, on a real engine started with `startScenes`. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import * as scene from "../../src/scene-entry.js";
import { boot, frames, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";
import Level from "./support/pause-menu/Level.js";
import Pause from "./support/pause-menu/Pause.js";
import { probe } from "./support/pause-menu/probe.js";

afterEach(stopEngines);

describe("pause menu", () => {
  it("the 2-file pause menu freezes then resumes the level", async () => {
    expect(Object.keys(scene)).toContain("useScenes");
    const engine = await boot();
    const errors: string[] = [];
    engine.errors.on((event) => errors.push(event.message));
    Object.assign(probe, { pressed: false, level: 0, menu: 0 });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    const nav = navigatorOf(engine);

    await frames(engine, 3);
    const before = probe.level;
    probe.pressed = true;
    await frames(engine, 1);
    const opened = { stack: [...nav.stack], level: probe.level };
    await frames(engine, 10);
    const underMenu = { level: probe.level - opened.level, menu: probe.menu };
    probe.pressed = true;
    await frames(engine, 1);
    const closed = { stack: [...nav.stack], level: probe.level, menu: probe.menu };
    await frames(engine, 5);

    expect({
      before,
      opened: opened.stack,
      underMenu,
      closed: closed.stack,
      resumed: probe.level - closed.level,
      menuAfterClose: probe.menu - closed.menu,
      errors,
    }).toEqual({
      before: 3,
      opened: ["Level", "Pause"],
      underMenu: { level: 0, menu: 10 },
      closed: ["Level"],
      resumed: 5,
      menuAfterClose: 0,
      errors: [],
    });
  });
});
