/** @file Scene navigation queue, through `startScenes` and `engine.inject("scenes")`. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { boot, gate, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** One scene per name; each logs `enter:<name>` in `log` when it is entered. */
function loggedScenes(log: string[], ...names: string[]): SceneFactory[] {
  return names.map((name) =>
    defineScene(name, () => {
      onEnter(() => {
        log.push(`enter:${name}`);
      });
    }),
  );
}

describe("scene navigation queue", () => {
  it("last request wins", async () => {
    const engine = await boot();
    const log: string[] = [];
    await startScenes(engine, manifestOf(...loggedScenes(log, "A", "B", "C")), "A");
    const navigator = navigatorOf(engine);

    const results = await Promise.all([navigator.replace("B"), navigator.replace("C")]);
    expect({ results, log, current: navigator.current }).toEqual({
      results: [
        { ok: false, reason: "superseded" },
        { ok: true, scene: "C", from: "A" },
      ],
      log: ["enter:A", "enter:C"],
      current: "C",
    });
  });

  it("identical request shares the promise", async () => {
    const engine = await boot();
    const log: string[] = [];
    const exiting = gate();
    const started = gate();
    const A = defineScene("A", () => {
      onExit(async () => {
        started.open();
        await exiting.promise;
      });
    });
    try {
      await startScenes(engine, manifestOf(A, ...loggedScenes(log, "B")), "A");
      const navigator = navigatorOf(engine);

      const twice = [navigator.replace("B"), navigator.replace("B")];
      await started.promise; // the request is running: A is leaving
      const during = navigator.replace("B");
      exiting.open();
      const results = await Promise.all([...twice, during]);

      expect({
        samePair: twice[0] === twice[1],
        sameRunning: twice[0] === during,
        oks: results.map((result) => result.ok),
        log,
      }).toEqual({ samePair: true, sameRunning: true, oks: [true, true, true], log: ["enter:B"] });
    } finally {
      exiting.open(); // the engine stop must never wait on this gate
    }
  });

  it("two engines two navigators", async () => {
    const first = await boot();
    const second = await boot();
    const logs: string[][] = [[], []];
    await startScenes(first, manifestOf(...loggedScenes(logs[0] ?? [], "A", "B")), "A");
    await startScenes(second, manifestOf(...loggedScenes(logs[1] ?? [], "A", "B")), "A");
    const [one, two] = [navigatorOf(first), navigatorOf(second)];

    await one.replace("B");
    expect({ distinct: one !== two, currents: [one.current, two.current], logs }).toEqual({
      distinct: true,
      currents: ["B", "A"],
      logs: [["enter:A", "enter:B"], ["enter:A"]],
    });
  });

  it("startScenes provides the navigator", async () => {
    const unknown = await boot();
    const known = await boot();
    const log: string[] = [];
    const before = unknown.disposables.size;

    const missing = await startScenes(unknown, manifestOf(), undefined);
    const provided = unknown.tryInject("scenes") !== undefined;
    const none = await startScenes(unknown, manifestOf(...loggedScenes(log, "A")), "Nope");
    await startScenes(known, manifestOf(...loggedScenes(log, "A")), "A");
    expect({
      provided,
      results: [missing, none],
      disposables: unknown.disposables.size - before,
      currents: [navigatorOf(unknown).current, navigatorOf(known).current],
      log,
    }).toEqual({
      provided: true,
      results: [undefined, undefined],
      disposables: 0,
      currents: [null, "A"],
      log: ["enter:A"],
    });
  });
});
