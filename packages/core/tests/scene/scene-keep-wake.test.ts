/** @file `back()` wakes the kept instance: same scopes, `fresh: false`, state sequences. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope, SceneEnterInfo, SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { onCleanup } from "../../src/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("KeepWakeHp"), defaults: { value: 1 } }]);

/** A keepAlive `Town` that records its entries and its first scopes, a `Pause` modal and the scenes `more` adds. */
async function town(tag: string, ...more: ReturnType<typeof plainScenes>) {
  const engine = await boot();
  const seen = { factories: 0, enters: [] as SceneEnterInfo[] };
  const scopes = new Map<string, IGwenScope>();
  const Probe = defineSystem(`KeepWakeProbe${tag}`, () => {
    const scope = getCurrentScope();
    if (scope !== null && !scopes.has("system")) scopes.set("system", scope);
  });
  const Town = defineScene(
    "Town",
    () => {
      seen.factories++;
      const scope = getCurrentScope();
      if (scope !== null && !scopes.has("scene")) scopes.set("scene", scope);
      useSystem(Probe());
      onEnter((_params, info) => {
        if (info !== undefined) seen.enters.push(info);
      });
    },
    { keepAlive: true },
  );
  const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
  await startScenes(engine, manifestOf(Town, Pause, ...plainScenes("House"), ...more), "Town");
  const scope = (name: string): IGwenScope => {
    const found = scopes.get(name);
    if (found === undefined) throw new Error(`${name}: no scope was kept`);
    return found;
  };
  const watch = (name: string): string[] => {
    const changes: string[] = [];
    scope(name).onStateChange((state, previous) => void changes.push(`${previous}>${state}`));
    return changes;
  };
  return { engine, navigator: navigatorOf(engine), seen, scope, watch };
}

describe("keepAlive wake", () => {
  it("back wakes the same instance with fresh false", async () => {
    const { navigator, seen, scope } = await town("A");

    await navigator.push("House");
    const slept = navigator.kept;
    const back = await navigator.back();

    expect({
      back: back.ok,
      slept,
      kept: navigator.kept,
      factories: seen.factories,
      enter: seen.enters.slice(1),
      state: scope("scene").state,
      current: navigator.current,
      history: navigator.history,
    }).toEqual({
      back: true,
      slept: 1,
      kept: 0,
      factories: 1,
      enter: [{ from: "House", fresh: false }],
      state: "active",
      current: "Town",
      history: ["Town"],
    });
  });

  it("back after a push to the same scene builds no third instance", async () => {
    const { navigator, seen, scope } = await town("E");
    const first = scope("scene");

    await navigator.push("Town");
    const afterPush = seen.factories;
    const back = await navigator.back();

    expect({
      back: back.ok,
      afterPush,
      factories: seen.factories,
      kept: navigator.kept,
      history: navigator.history,
      state: first.state,
    }).toEqual({
      back: true,
      afterPush: 2,
      factories: 2,
      kept: 0,
      history: ["Town"],
      state: "active",
    });
  });

  it("scene scope states over a modal, push and back", async () => {
    const { navigator, watch } = await town("B");
    const changes = watch("scene");

    await navigator.push("Pause");
    await navigator.push("House");
    await navigator.back();

    expect(changes).toEqual(["active>covered", "covered>active", "active>asleep", "asleep>active"]);
  });

  it("system scope states over sleep and wake", async () => {
    const { navigator, watch } = await town("C");
    const changes = watch("system");

    await navigator.push("House");
    await navigator.back();

    expect(changes).toEqual(["active>asleep", "asleep>dormant", "dormant>active"]);
  });

  it("a failed push wakes the sleeping scene", async () => {
    const broken = defineScene("Broken", () => {
      onEnter(() => {
        throw new Error("Broken refused");
      });
    });
    const { navigator, seen, scope } = await town("D", broken);

    const failure = await rejectionOf(navigator.push("Broken"));

    expect({
      message: failure instanceof Error ? failure.message : failure,
      state: scope("scene").state,
      factories: seen.factories,
      kept: navigator.kept,
      current: navigator.current,
      history: navigator.history,
    }).toEqual({
      message: "Broken refused",
      state: "active",
      factories: 1,
      kept: 0,
      current: "Town",
      history: ["Town"],
    });
  });

  it("stop with a sleeping scene runs its cleanups once", async () => {
    const engine = await boot();
    const exits: SceneExitInfo[] = [];
    let cleanups = 0;
    const Town = defineScene(
      "Town",
      () => {
        onCleanup(() => void cleanups++);
        onExit((info) => void exits.push(info));
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    await navigatorOf(engine).push("House");
    const asleep = { cleanups, exits: [...exits] };

    await engine.stop();

    expect({ asleep, cleanups, exits }).toEqual({
      asleep: { cleanups: 0, exits: [{ to: "House", kept: true }] },
      cleanups: 1,
      exits: [{ to: "House", kept: true }],
    });
  });

  it("an actor born while Town sleeps belongs to House and goes with it", async () => {
    const engine = await boot();
    const born: { owner: string | null; cleanups: number; state: string } = {
      owner: null,
      cleanups: 0,
      state: "",
    };
    const town: { scope: IGwenScope | null; spawn: () => void } = { scope: null, spawn: () => {} };
    const Thing = defineActor("KeepWakeThing", Prefab, () => {
      onCleanup(() => void born.cleanups++);
      born.owner = getCurrentScope()?.owner?.scene ?? null;
    });
    await engine.use(Thing._plugin);
    // The spawn runs from a hook of the engine, not of a scene: only the frame slot says whose it is.
    const hand: { spawn: (() => void) | null } = { spawn: null };
    engine.hooks.hook("engine:update", () => {
      hand.spawn?.();
      hand.spawn = null;
    });
    const Town = defineScene(
      "Town",
      () => {
        town.scope = getCurrentScope();
        const things = useActor(Thing);
        town.spawn = () => void (hand.spawn = () => void things.spawn());
      },
      { keepAlive: true },
    );
    const House = defineScene("House", () => {
      const things = useActor(Thing);
      hand.spawn = () => void things.spawn();
    });
    await startScenes(engine, manifestOf(Town, House), "Town");
    const navigator = navigatorOf(engine);

    await navigator.push("House");
    await engine.advance(1 / 60);
    const inHouse = { ...born, state: town.scope?.state ?? "missing" };
    await navigator.back();
    const afterBack = born.cleanups;
    born.owner = null;
    town.spawn();
    await engine.advance(1 / 60);

    expect({ inHouse, afterBack, townOwner: born.owner }).toEqual({
      inHouse: { owner: "House", cleanups: 0, state: "asleep" },
      afterBack: 1,
      townOwner: "Town",
    });
  });
});
