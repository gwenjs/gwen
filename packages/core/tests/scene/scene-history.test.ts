/** @file `push` of a plain scene keeps the current one as a history entry, `back` returns to it. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** What `onEnter` of a scene received: its params and its info. */
type Entered = readonly [Record<string, unknown> | undefined, unknown];

/** A scene that records its entries; it throws `failure` from `onEnter` while `fails` is true. */
function probe(name: string, failure: unknown = new Error(`${name} fails`)) {
  const state = { entered: [] as Entered[], fails: false };
  const scene = defineScene(name, () => {
    onEnter((params, info) => {
      state.entered.push([params, info]);
      if (state.fails) throw failure;
    });
  });
  return Object.assign(state, { scene });
}

/** An engine started on the first of `scenes` (a plain scene by name, or a factory). */
async function start(...scenes: (string | SceneFactory)[]) {
  const engine = await boot();
  const all = scenes.flatMap((scene) => (typeof scene === "string" ? plainScenes(scene) : [scene]));
  const [first] = all;
  expect(first).toBeDefined();
  if (first === undefined) throw new Error("start needs a scene");
  await startScenes(engine, manifestOf(...all), first.sceneName);
  return { engine, navigator: navigatorOf(engine) };
}

/** A scene whose cleanup throws `failure` once `fail.on` is true: its leave fails. */
function failingLeave(name: string, failure: unknown) {
  const fail = { on: false };
  const scene = defineScene(name, () => {
    onCleanup(() => {
      if (fail.on) throw failure;
    });
  });
  return Object.assign(fail, { scene });
}

function recordStack(engine: GwenEngine): string[][] {
  const calls: string[][] = [];
  engine.hooks.hook("scene:stack", (stack) => void calls.push([...stack]));
  return calls;
}

describe("push and back", () => {
  it("back past the first entry", async () => {
    const { navigator } = await start("Town", "House");

    const pushed = await navigator.push("House");
    const first = await navigator.back();
    const second = await navigator.back();

    expect({
      pushed,
      first,
      second,
      history: [...navigator.history],
      current: navigator.current,
    }).toEqual({
      pushed: { ok: true, scene: "House", from: "Town" },
      first: { ok: true, scene: "Town", from: "House" },
      second: { ok: false, reason: "empty-history" },
      history: ["Town"],
      current: "Town",
    });
  });

  it("push then back returns", async () => {
    const town = probe("Town");
    const house = probe("House");
    const { engine, navigator } = await start("Boot", town.scene, house.scene);
    const stacks = recordStack(engine);
    await navigator.replace("Town", { gate: 1 });
    const first = [...navigator.history];
    const pushed = await navigator.push("House", { door: "north" });
    const second = [...navigator.history];
    const back = await navigator.back();

    expect({
      pushed,
      back,
      histories: [first, second, [...navigator.history]],
      town: town.entered,
      house: house.entered,
      stacks,
    }).toEqual({
      pushed: { ok: true, scene: "House", from: "Town" },
      back: { ok: true, scene: "Town", from: "House" },
      histories: [["Town"], ["Town", "House"], ["Town"]],
      town: [
        [{ gate: 1 }, { from: "Boot", fresh: true }],
        [{ gate: 1 }, { from: "House", fresh: true }],
      ],
      house: [[{ door: "north" }, { from: "Town", fresh: true }]],
      stacks: [],
    });
  });

  it("a failed push keeps the scene", async () => {
    const failure = new Error("House cannot open");
    const house = probe("House", failure);
    house.fails = true;
    const { navigator } = await start("Town", house.scene);

    const rejected = await rejectionOf(navigator.push("House"));

    expect({
      same: rejected === failure,
      current: navigator.current,
      history: [...navigator.history],
    }).toEqual({ same: true, current: "Town", history: ["Town"] });
  });

  it("a failed back keeps the current scene", async () => {
    const failure = new Error("Town cannot open again");
    const town = probe("Town", failure);
    const { navigator } = await start(town.scene, "House");
    await navigator.push("House");
    town.fails = true;

    const rejected = await rejectionOf(navigator.back());

    expect({
      same: rejected === failure,
      current: navigator.current,
      history: [...navigator.history],
    }).toEqual({ same: true, current: "House", history: ["Town", "House"] });
  });

  it("back retries after double failure", async () => {
    const menu = probe("Menu");
    const bad = probe("Bad");
    bad.fails = true;
    const { navigator } = await start("Start", menu.scene, bad.scene);
    await navigator.replace("Menu");
    menu.fails = true;

    await rejectionOf(navigator.replace("Bad"));
    const lost = { current: navigator.current, history: [...navigator.history] };
    menu.fails = false;
    const back = await navigator.back();

    expect({ lost, back, current: navigator.current }).toMatchObject({
      lost: { current: null, history: ["Menu"] },
      back: { ok: true, scene: "Menu" },
      current: "Menu",
    });
  });

  it("history holds 32 entries", async () => {
    const names = Array.from({ length: 34 }, (_, at) => `S${at}`);
    const { navigator } = await start(...names);

    for (const name of names.slice(1)) await navigator.push(name);
    const history = [...navigator.history];
    const backs = [];
    for (let at = 0; at < 32; at++) backs.push(await navigator.back());

    expect({
      history,
      oks: backs.filter((back) => back.ok).length,
      last: backs[31],
      current: navigator.current,
    }).toEqual({
      history: names.slice(2),
      oks: 31,
      last: { ok: false, reason: "empty-history" },
      current: "S2",
    });
  });

  it("clearHistory empties the history", async () => {
    const { navigator } = await start("Town", "House", "Title");
    await navigator.push("House");
    const before = [...navigator.history];

    await navigator.replace("Title", undefined, { clearHistory: true });
    const back = await navigator.back();

    expect({ before, history: [...navigator.history], back }).toEqual({
      before: ["Town", "House"],
      history: ["Title"],
      back: { ok: false, reason: "empty-history" },
    });
  });

  it("two engines, own history", async () => {
    const { navigator: a } = await start("Town", "House");
    const { navigator: b } = await start("Town", "House");

    await a.push("House");

    expect({ a: [...a.history], b: [...b.history], back: await b.back() }).toEqual({
      a: ["Town", "House"],
      b: ["Town"],
      back: { ok: false, reason: "empty-history" },
    });
  });

  it("replace keeps lower entries", async () => {
    const { navigator } = await start("Town", "House", "Title");
    await navigator.push("House");

    await navigator.replace("Title");
    const replaced = [...navigator.history];
    const back = await navigator.back();

    expect({ replaced, back, current: navigator.current }).toMatchObject({
      replaced: ["Town", "Title"],
      back: { ok: true, scene: "Town", from: "Title" },
      current: "Town",
    });
  });
});

describe("push and back around overlays and failed leaves", () => {
  const pause = () => defineScene("Pause", () => {}, { overlay: "modal" });

  it("back closes the top overlay first, a plain push closes them all with one scene:stack", async () => {
    const { engine, navigator } = await start("Town", "House", pause());
    await navigator.push("House");
    await navigator.push("Pause");
    const closed = await navigator.back();
    const afterBack = { stack: [...navigator.stack], history: [...navigator.history] };
    await navigator.push("Pause");
    const stacks = recordStack(engine);

    const pushed = await navigator.push("Town");

    expect({ closed, afterBack, pushed, history: [...navigator.history], stacks }).toMatchObject({
      closed: { ok: true, from: "Pause" },
      afterBack: { stack: ["House"], history: ["Town", "House"] },
      pushed: { ok: true, scene: "Town", from: "House" },
      history: ["Town", "House", "Town"],
      stacks: [["Town"]],
    });
  });

  it("a push whose leave throws is reported and the move goes on", async () => {
    const failure = new Error("Town cannot leave");
    const town = failingLeave("Town", failure);
    const { engine, navigator } = await start(town.scene, "House");
    const reported: unknown[] = [];
    engine.errors.on((event) => void reported.push([event.message, event.source]));
    town.on = true;

    const pushed = await rejectionOf(navigator.push("House"));

    expect({
      pushed,
      current: navigator.current,
      history: [...navigator.history],
      reported,
    }).toEqual({
      pushed: { ok: true, scene: "House", from: "Town" },
      current: "House",
      history: ["Town", "House"],
      reported: [["Town cannot leave", "scene:Town"]],
    });
  });

  it("a back whose leave throws is reported and the move goes on", async () => {
    const failure = new Error("House cannot leave");
    const house = failingLeave("House", failure);
    const { engine, navigator } = await start("Town", house.scene);
    await navigator.push("House");
    const reported: unknown[] = [];
    engine.errors.on((event) => void reported.push([event.message, event.source]));
    house.on = true;

    const back = await rejectionOf(navigator.back());

    expect({
      back,
      current: navigator.current,
      history: [...navigator.history],
      reported,
    }).toEqual({
      back: { ok: true, scene: "Town", from: "House" },
      current: "Town",
      history: ["Town"],
      reported: [["House cannot leave", "scene:House"]],
    });
  });
});
