/** @file A keepAlive scene left by `push` sleeps: kept, halted, silent. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { useHook } from "../../src/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "keep-sleep:ping": () => void;
  }
}

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("KeepSleepHp"), defaults: { value: 1 } }]);

/** A keepAlive `Town` with a probe system and an actor, and a plain `House`, on a new engine. */
async function town(tag: string) {
  const engine = await boot();
  const seen = { update: 0, render: 0, heard: 0, factories: 0 };
  const scopes = new Map<string, IGwenScope>();
  const keep = (name: string): void => {
    const scope = getCurrentScope();
    if (scope !== null && !scopes.has(name)) scopes.set(name, scope);
  };
  const Thing = defineActor(`KeepSleepThing${tag}`, Prefab, () => keep("actor"));
  await engine.use(Thing._plugin);
  const Probe = defineSystem(`KeepSleepProbe${tag}`, () => {
    keep("system");
    useHook("engine:update", () => void seen.update++);
    useHook("engine:render", () => void seen.render++);
    useHook("keep-sleep:ping", () => void seen.heard++);
  });
  const Town = defineScene(
    "Town",
    () => {
      seen.factories++;
      keep("scene");
      useSystem(Probe());
      const thing = useActor(Thing);
      onEnter(() => void thing.spawn());
    },
    { keepAlive: true },
  );
  await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
  const states = (): string[] =>
    ["scene", "system", "actor"].map((name) => scopes.get(name)?.state ?? "missing");
  return { engine, navigator: navigatorOf(engine), seen, states };
}

/** Advance `count` fixed steps. */
async function steps(engine: { advance(dt: number): Promise<void> }, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

describe("keepAlive sleep", () => {
  it("push from a keepAlive scene leaves it asleep and kept", async () => {
    const { engine, navigator, seen } = await town("A");
    await steps(engine, 2);
    const before = seen.update;

    const pushed = await navigator.push("House");
    await steps(engine, 30);

    expect({
      pushed: pushed.ok,
      ticks: seen.update - before,
      kept: navigator.kept,
      history: navigator.history,
      factories: seen.factories,
    }).toEqual({ pushed: true, ticks: 0, kept: 1, history: ["Town", "House"], factories: 1 });
  });

  it("asleep scopes get no update, no render and no event", async () => {
    const { engine, navigator, seen, states } = await town("B");
    await steps(engine, 1);
    const awake = { update: seen.update, render: seen.render, states: states() };
    await engine.hooks.callHook("keep-sleep:ping");
    const heard = seen.heard;

    await navigator.push("House");
    const at = { ...seen };
    await steps(engine, 3);
    await engine.hooks.callHook("keep-sleep:ping");

    expect({
      awake: { update: awake.update, render: awake.render, heard, states: awake.states },
      asleep: states(),
      delta: {
        update: seen.update - at.update,
        render: seen.render - at.render,
        heard: seen.heard - at.heard,
      },
    }).toEqual({
      awake: { update: 1, render: 1, heard: 1, states: ["active", "active", "active"] },
      asleep: ["asleep", "asleep", "asleep"],
      delta: { update: 0, render: 0, heard: 0 },
    });
  });

  it("a sleep on one engine leaves the other engine awake", async () => {
    const a = await town("C");
    const b = await town("D");

    await a.navigator.push("House");
    const beforeB = b.seen.update;
    await steps(b.engine, 3);

    expect({
      a: a.states(),
      b: b.states(),
      bTicks: b.seen.update - beforeB,
      bKept: b.navigator.kept,
    }).toEqual({
      a: ["asleep", "asleep", "asleep"],
      b: ["active", "active", "active"],
      bTicks: 3,
      bKept: 0,
    });
  });
});
