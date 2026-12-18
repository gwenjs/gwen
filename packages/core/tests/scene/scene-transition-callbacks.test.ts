/** @file `onTransitionExit` and `onTransitionEnter` run in the transition gates of `startScenes`. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry, NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onTransitionEnter, onTransitionExit } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  frames,
  gate,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const NEVER = (): Promise<void> => new Promise<void>(() => {});

type Payload = { from: string; to: string };

/** An engine in scene `A`, its logger entries, and a log the hooks and callbacks write to. */
async function started(scenes: SceneFactory[]) {
  const entries: GwenLogEntry[] = [];
  const log: string[] = [];
  const engine = await boot({
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  await startScenes(engine, manifestOf(...scenes), "A");
  return { engine, navigator: navigatorOf(engine), entries, log };
}

/** Scene `name` with the given `onTransitionExit` and `onTransitionEnter` callbacks, in call order. */
function scene(
  name: string,
  exits: Array<(payload: Payload) => void | Promise<void>> = [],
  enters: Array<(payload: Payload) => void | Promise<void>> = [],
  options?: { overlay: "modal" },
): SceneFactory {
  return defineScene(
    name,
    () => {
      for (const cb of exits) onTransitionExit(cb);
      for (const cb of enters) onTransitionEnter(cb);
    },
    options,
  );
}

const warnings = (entries: GwenLogEntry[]): string[] =>
  entries.filter((entry) => entry.level === "warn").map((entry) => entry.message);

const TAIL = "did not end within 5 s. The navigation goes on without it.";

/** What `replace("B")` did after 47 and after 6 more frames of 0.1 s. */
async function observe(
  engine: Awaited<ReturnType<typeof started>>["engine"],
  navigator: Awaited<ReturnType<typeof started>>["navigator"],
  before: () => Promise<void> = async () => {},
) {
  const settled: NavigationResult[] = [];
  void navigator.replace("B").then((result) => void settled.push(result));
  await before();
  const seen = [];
  for (const count of [47, 6]) {
    await frames(engine, count);
    seen.push({ settled: [...settled], current: navigator.current });
  }
  return seen;
}

const CUT_LEAVE = [
  { settled: [], current: "A" },
  { settled: [{ ok: true, scene: "B", from: "A" }], current: "B" },
];

const CUT_ENTER = [
  { settled: [], current: "B" },
  { settled: [{ ok: true, scene: "B", from: "A" }], current: "B" },
];

describe("the transition callbacks", () => {
  it("transition callbacks run in order around the hooks", async () => {
    const A = scene("A", [() => void log.push("exit 1"), () => void log.push("exit 2")]);
    const B = scene("B", [], [() => void log.push("enter 1"), () => void log.push("enter 2")]);
    const { engine, navigator, log } = await started([A, B]);
    engine.hooks.hook("scene:transition:leave", () => void log.push("hook leave"));
    engine.hooks.hook("scene:transition:enter", () => void log.push("hook enter"));

    await navigator.replace("B");

    expect(log).toEqual(["hook leave", "exit 1", "exit 2", "enter 1", "enter 2", "hook enter"]);
  });

  it("transition callbacks get from and to", async () => {
    const seen: Payload[] = [];
    const A = scene("A", [(payload) => void seen.push({ ...payload })]);
    const B = scene("B", [], [(payload) => void seen.push({ ...payload })]);
    const { navigator } = await started([A, B]);

    await navigator.replace("B");

    expect(seen).toEqual([
      { from: "A", to: "B" },
      { from: "A", to: "B" },
    ]);
  });

  it("a stuck onTransitionExit is cut at 5 s with one warning", async () => {
    const { engine, navigator, entries } = await started([scene("A", [NEVER]), scene("B")]);

    const seen = await observe(engine, navigator);

    expect({ seen, warned: warnings(entries) }).toEqual({
      seen: CUT_LEAVE,
      warned: [`[scene] The leave transition from "A" to "B" ${TAIL}`],
    });
  });

  it("a stuck onTransitionEnter is cut at 5 s with one warning", async () => {
    const { engine, navigator, entries } = await started([scene("A"), scene("B", [], [NEVER])]);

    const seen = await observe(engine, navigator);

    expect({ seen, warned: warnings(entries) }).toEqual({
      seen: CUT_ENTER,
      warned: [`[scene] The enter transition from "A" to "B" ${TAIL}`],
    });
  });

  it("a 3 s hook then a stuck callback is cut at 5 s in total", async () => {
    const { engine, navigator, entries } = await started([scene("A", [NEVER]), scene("B")]);
    const hook = gate();
    engine.hooks.hook("scene:transition:leave", () => hook.promise);
    const settled: NavigationResult[] = [];
    void navigator.replace("B").then((result) => void settled.push(result));
    const seen = [];

    await frames(engine, 30);
    hook.open();
    for (const count of [17, 6]) {
      await frames(engine, count);
      seen.push({ settled: [...settled], current: navigator.current });
    }

    expect({ seen, warned: warnings(entries) }).toEqual({
      seen: CUT_LEAVE,
      warned: [`[scene] The leave transition from "A" to "B" ${TAIL}`],
    });
  });

  it("a leave hook that ends after the cut runs no later callback", async () => {
    const log: string[] = [];
    const A = scene("A", [() => void log.push("exit")]);
    const B = scene("B", [], [() => void log.push("enter")]);
    const { engine, navigator } = await started([A, B]);
    const hook = gate();
    engine.hooks.hook("scene:transition:leave", () => hook.promise);

    const seen = await observe(engine, navigator);
    hook.open();
    await frames(engine, 2);

    // B is in after the cut (its enter callback ran); the late hook starts no `onTransitionExit`.
    expect({ seen, log }).toEqual({ seen: CUT_LEAVE, log: ["enter"] });
  });

  it("an enter callback that ends after the cut runs no later hook", async () => {
    const log: string[] = [];
    const late = gate();
    const B = scene("B", [], [() => late.promise]);
    const { engine, navigator } = await started([scene("A"), B]);
    engine.hooks.hook("scene:transition:enter", () => void log.push("hook enter"));

    const seen = await observe(engine, navigator);
    late.open();
    await frames(engine, 2);

    expect({ seen, log }).toEqual({ seen: CUT_ENTER, log: [] });
  });

  it("a rejecting onTransitionExit rejects the navigation", async () => {
    const calls: string[] = [];
    const cleanups: string[] = [];
    const failure = new Error("exit 1 failed");
    const A = scene("A", [
      () => {
        calls.push("exit 1");
        throw failure;
      },
      () => void calls.push("exit 2"),
    ]);
    const B = defineScene("B", () => {
      onCleanup(() => void cleanups.push("B"));
    });
    const { engine, navigator } = await started([A, B]);
    const history = [...navigator.history];
    const listeners = engine.getStats().hookListeners;

    const thrown = await rejectionOf(navigator.replace("B"));

    expect({
      thrown,
      calls,
      current: navigator.current,
      history: navigator.history,
      cleanups,
      listeners: engine.getStats().hookListeners - listeners,
    }).toEqual({
      thrown: failure,
      calls: ["exit 1"],
      current: "A",
      history,
      cleanups: ["B"],
      listeners: 0,
    });
  });

  it("a rejecting onTransitionEnter rejects the navigation", async () => {
    const failure = new Error("enter 1 failed");
    const B = scene(
      "B",
      [],
      [
        () => {
          throw failure;
        },
      ],
    );
    const { engine, navigator } = await started([scene("A"), B]);
    const listeners = engine.getStats().hookListeners;

    const thrown = await rejectionOf(navigator.replace("B"));

    expect({
      thrown,
      current: navigator.current,
      history: navigator.history,
      listeners: engine.getStats().hookListeners - listeners,
    }).toEqual({ thrown: failure, current: "B", history: ["B"], listeners: 0 });
  });

  it("transition callbacks run only between two scenes", async () => {
    const log: string[] = [];
    const both = [(p: Payload) => void log.push(`exit ${p.from}>${p.to}`)];
    const enter = [(p: Payload) => void log.push(`enter ${p.from}>${p.to}`)];
    const Pause = scene("Pause", both, enter, { overlay: "modal" });
    const { navigator } = await started([scene("A", both, enter), scene("B", both, enter), Pause]);
    const first = [...log];

    await navigator.push("Pause");
    await navigator.back();
    const afterModal = [...log];
    await navigator.replace("B");

    expect({ first, afterModal, last: log }).toEqual({
      first: [],
      afterModal: [],
      last: ["exit A>B", "enter A>B"],
    });
  });
});
