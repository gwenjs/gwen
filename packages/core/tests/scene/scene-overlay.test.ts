/**
 * @file Modal and passthrough overlay scenes, through `startScenes`, `engine.inject("scenes")` and
 * `engine.advance`. Every scene counts its update and render calls with `useHook` handlers.
 */

import { afterEach, describe, expect, it } from "vitest";
import { CoreErrorCodes } from "@gwenjs/schema";
import type { GwenSceneOptions } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { useTimer } from "../../src/system/index.js";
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

/** How often a scene handler ran. */
interface Probe {
  updates: number;
  renders: number;
}

function probe(): Probe {
  return { updates: 0, renders: 0 };
}

/** A scene whose `engine:update` and `engine:render` handlers count into `counts`. */
function probed(
  name: string,
  counts: Probe,
  options?: GwenSceneOptions,
  extra: () => void = () => {},
): SceneFactory {
  return defineScene(
    name,
    () => {
      useHook("engine:update", () => {
        counts.updates++;
      });
      useHook("engine:render", () => {
        counts.renders++;
      });
      extra();
    },
    options,
  );
}

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

const holds = (engine: GwenEngine): string[] => [...engine.time.simulationHoldReasons];

describe("scene overlays", () => {
  it("a modal freezes update and keeps render", async () => {
    const engine = await boot();
    const level = probe();
    const menu = probe();
    await startScenes(
      engine,
      manifestOf(probed("Level", level), probed("Menu", menu, { overlay: "modal" })),
      "Level",
    );
    engine.time.timeScale = 0.5;

    const opened = await navigatorOf(engine).push("Menu");
    await frames(engine, 30);

    expect({
      opened,
      level,
      menu,
      paused: engine.time.simulationPaused,
      reasons: holds(engine),
      timeScale: engine.time.timeScale,
    }).toEqual({
      opened: { ok: true, scene: "Menu", from: "Level" },
      level: { updates: 0, renders: 30 },
      menu: { updates: 30, renders: 30 },
      paused: true,
      reasons: ["overlay"],
      timeScale: 0.5,
    });
  });

  it("back resumes the level", async () => {
    const engine = await boot();
    const level = probe();
    let fired = 0;
    const Level = probed("Level", level, undefined, () => {
      useTimer(0.5, () => {
        fired++;
      });
    });
    await startScenes(
      engine,
      manifestOf(Level, probed("Menu", probe(), { overlay: "modal" })),
      "Level",
    );
    const navigator = navigatorOf(engine);

    const opened = await navigator.push("Menu");
    await frames(engine, 40);
    const underModal = { fired, updates: level.updates };
    const closed = await navigator.back();
    await frames(engine, 40);

    expect({
      opened,
      underModal,
      closed,
      stack: navigator.stack,
      paused: engine.time.simulationPaused,
      reasons: holds(engine),
      after: { fired, updates: level.updates },
    }).toEqual({
      opened: { ok: true, scene: "Menu", from: "Level" },
      underModal: { fired: 0, updates: 0 },
      closed: { ok: true, scene: "Level", from: "Menu" },
      stack: ["Level"],
      paused: false,
      reasons: [],
      after: { fired: 1, updates: 40 },
    });
  });

  it("the ninth overlay is too-deep", async () => {
    const engine = await boot();
    const names = Array.from({ length: 9 }, (_, at) => `Over${at + 1}`);
    const overlays = names.map((name) => defineScene(name, () => {}, { overlay: "modal" }));
    await startScenes(
      engine,
      manifestOf(
        ...overlays,
        defineScene("Level", () => {}),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    const results = [];
    for (const name of names) results.push(await navigator.push(name));

    expect({ results, stack: navigator.stack }).toEqual({
      results: [
        ...names.slice(0, 8).map((name, at) => ({
          ok: true,
          scene: name,
          from: at === 0 ? "Level" : names[at - 1],
        })),
        { ok: false, reason: "too-deep" },
      ],
      stack: ["Level", ...names.slice(0, 8)],
    });
  });

  it("already-open and empty-history", async () => {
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

    const empty = await navigator.back();
    const first = await navigator.push("Pause");
    const again = await navigator.push("Pause");

    expect({ empty, first, again, stack: navigator.stack }).toMatchObject({
      empty: { ok: false, reason: "empty-history" },
      first: { ok: true, scene: "Pause", from: "Level" },
      again: { ok: false, reason: "already-open" },
      stack: ["Level", "Pause"],
    });
  });

  it("close reaches an overlay under another", async () => {
    const engine = await boot();
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Pause", () => {}, { overlay: "modal" }),
        defineScene("Toast", () => {}, { overlay: "passthrough" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");
    await navigator.push("Toast");

    const closed = await navigator.close("Pause");
    const again = await navigator.close("Pause");

    expect({
      closed,
      again,
      stack: navigator.stack,
      paused: engine.time.simulationPaused,
      reasons: holds(engine),
    }).toMatchObject({
      closed: { ok: true, scene: "Toast", from: "Pause" },
      again: { ok: false, reason: "not-open" },
      stack: ["Level", "Toast"],
      paused: false,
      reasons: [],
    });
  });

  it("replace closes overlays and frees the hold", async () => {
    const engine = await boot();
    const hud = probe();
    await startScenes(
      engine,
      manifestOf(
        defineScene("Level", () => {}),
        defineScene("Level2", () => {}),
        probed("HUD", hud, { overlay: "passthrough" }),
        defineScene("Pause", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("HUD");
    await navigator.push("Pause");
    await frames(engine, 10);
    const underModal = { ...hud };

    const replaced = await navigator.replace("Level2");

    expect({
      underModal,
      replaced,
      stack: navigator.stack,
      paused: engine.time.simulationPaused,
      reasons: holds(engine),
    }).toEqual({
      underModal: { updates: 0, renders: 10 },
      replaced: { ok: true, scene: "Level2", from: "Level" },
      stack: ["Level2"],
      paused: false,
      reasons: [],
    });
  });

  it("a throwing modal leaves no hold", async () => {
    const engine = await boot();
    const level = probe();
    const failure = new Error("the modal cannot open");
    const Broken = defineScene(
      "Broken",
      () => {
        onEnter(() => {
          throw failure;
        });
      },
      { overlay: "modal" },
    );
    await startScenes(engine, manifestOf(probed("Level", level), Broken), "Level");
    const navigator = navigatorOf(engine);

    const rejected = await rejectionOf(navigator.push("Broken"));
    await frames(engine, 5);

    expect({
      sameError: rejected === failure,
      reasons: holds(engine),
      stack: navigator.stack,
      level,
    }).toEqual({
      sameError: true,
      reasons: [],
      stack: ["Level"],
      level: { updates: 5, renders: 5 },
    });
  });

  it("a modal on one engine spares the other", async () => {
    const first = await boot();
    const second = await boot();
    for (const engine of [first, second]) {
      await startScenes(
        engine,
        manifestOf(
          defineScene("Level", () => {}),
          defineScene("Pause", () => {}, { overlay: "modal" }),
        ),
        "Level",
      );
    }

    await navigatorOf(first).push("Pause");

    expect({
      first: { paused: first.time.simulationPaused, stack: navigatorOf(first).stack },
      second: { paused: second.time.simulationPaused, stack: navigatorOf(second).stack },
    }).toEqual({
      first: { paused: true, stack: ["Level", "Pause"] },
      second: { paused: false, stack: ["Level"] },
    });
  });

  it("replace to an overlay rejects", async () => {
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

  it("two modals take one hold", async () => {
    const engine = await boot();
    const level = probe();
    await startScenes(
      engine,
      manifestOf(
        probed("Level", level),
        defineScene("First", () => {}, { overlay: "modal" }),
        defineScene("Second", () => {}, { overlay: "modal" }),
      ),
      "Level",
    );
    const navigator = navigatorOf(engine);

    await navigator.push("First");
    await navigator.push("Second");
    const both = holds(engine);
    await navigator.back();
    const afterFirstBack = { reasons: holds(engine), entries: navigator.entries };
    await frames(engine, 3);
    const levelUnderOne = level.updates;
    await navigator.back();

    expect({
      both,
      afterFirstBack: {
        reasons: afterFirstBack.reasons,
        states: afterFirstBack.entries.map((entry) => `${entry.name}:${entry.state}`),
      },
      levelUnderOne,
      reasons: holds(engine),
    }).toEqual({
      both: ["overlay"],
      afterFirstBack: { reasons: ["overlay"], states: ["Level:covered", "First:active"] },
      levelUnderOne: 0,
      reasons: [],
    });
  });
});
