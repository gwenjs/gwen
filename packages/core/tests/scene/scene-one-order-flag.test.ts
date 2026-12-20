/** @file The order of a move with `__GWEN_SCENE_PRELOAD__` off: the target is built before the leave, as with it on. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";
import { rejectionOf } from "./support/scene-nav-harness.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

type Modules = typeof import("../../src/scene-entry.js");
type Scene = ReturnType<Modules["defineScene"]>;

/** Reload the modules with the flag `__GWEN_SCENE_PRELOAD__` off: an engine on `A` and the scenes `make` defines. */
async function bootFlagOff(make: (m: Modules, engine: GwenEngine) => Scene[]) {
  vi.unstubAllGlobals();
  vi.stubGlobal("__GWEN_SCENE_PRELOAD__", false);
  vi.resetModules();
  const { startScenes } = await import("../../src/bootstrap.js");
  const { createEngine } = await import("../../src/node.js");
  const modules = await import("../../src/scene-entry.js");
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  await engine.startExternal();
  const scenes = make(modules, engine);
  await startScenes(engine, (r) => scenes.forEach((scene) => r.register(scene)), "A");
  return engine.inject("scenes");
}

/** A scene that logs its factory, its onEnter and its onExit; `failFactory` throws on its 1st run. */
function logged(m: Modules, name: string, log: string[], failFactory = false): Scene {
  let runs = 0;
  return m.defineScene(name, () => {
    runs += 1;
    log.push(`${name}:factory`);
    if (failFactory && runs === 1) throw new Error(`factory of ${name}`);
    m.onEnter(() => void log.push(`${name}:enter`));
    m.onExit(() => void log.push(`${name}:exit`));
  });
}

describe("one order of a move with the flag scenePreload off", () => {
  it("flag off: replace A -> B runs B factory, A onExit, B onEnter", async () => {
    const log: string[] = [];
    const navigator = await bootFlagOff((m) => [logged(m, "A", log), logged(m, "B", log)]);
    log.length = 0;

    await navigator.replace("B");

    expect(log).toEqual(["B:factory", "A:exit", "B:enter"]);
  });

  it("flag off: a B factory that throws re-enters A", async () => {
    const log: string[] = [];
    const navigator = await bootFlagOff((m) => [logged(m, "A", log), logged(m, "B", log, true)]);
    log.length = 0;

    await rejectionOf(navigator.replace("B"));

    expect({ log, current: navigator.current }).toEqual({
      log: ["B:factory", "A:exit", "A:factory", "A:enter"],
      current: "A",
    });
  });

  it("flag off: a modal factory runs once, before any hold", async () => {
    const holds: string[][] = [];
    const navigator = await bootFlagOff((m, engine) => [
      m.defineScene("A", () => {}),
      m.defineScene("Pause", () => void holds.push([...engine.time.simulationHoldReasons]), {
        overlay: "modal",
      }),
    ]);

    await navigator.push("Pause");

    expect(holds).toEqual([[]]);
  });

  it("flag off: same-scene replace leaves first: B:exit, B:factory, B:enter", async () => {
    const log: string[] = [];
    const navigator = await bootFlagOff((m) => [logged(m, "A", log), logged(m, "B", log)]);
    log.length = 0;

    await navigator.replace("B");
    await navigator.replace("B", { again: 1 });

    // The whole log: B is built first on the way in, then the re-entry leaves B before it builds B again.
    expect(log).toEqual(["B:factory", "A:exit", "B:enter", "B:exit", "B:factory", "B:enter"]);
  });

  it("flag off: push then back build the target first", async () => {
    const log: string[] = [];
    const navigator = await bootFlagOff((m) => [logged(m, "A", log), logged(m, "B", log)]);
    log.length = 0;

    await navigator.push("B");
    await navigator.back();

    expect(log).toEqual(["B:factory", "A:exit", "B:enter", "A:factory", "B:exit", "A:enter"]);
  });
});
