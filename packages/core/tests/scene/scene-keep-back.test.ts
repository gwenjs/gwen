/** @file `back()` wakes the kept instance: same scopes, `fresh: false`, state sequences, `scene:wake`. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope, SceneEnterInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** A keepAlive `Town` that records its entries and its first scopes, a `Pause` modal and the scenes `more` adds. */
async function town(tag: string, ...more: ReturnType<typeof plainScenes>) {
  const engine = await boot();
  const enters: SceneEnterInfo[] = [];
  const seen = { factories: 0 };
  const scopes = new Map<string, IGwenScope>();
  const Probe = defineSystem(`KeepBackProbe${tag}`, () => {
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
        if (info !== undefined) enters.push(info);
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
  return { engine, navigator: navigatorOf(engine), seen, enters, scope, watch };
}

describe("keepAlive back", () => {
  it("back wakes the same instance with fresh false", async () => {
    const { navigator, seen, enters, scope } = await town("A");

    await navigator.push("House");
    const back = await navigator.back();

    expect({
      back: back.ok,
      kept: navigator.kept,
      factories: seen.factories,
      enter: enters.slice(1),
      state: scope("scene").state,
      current: navigator.current,
      history: navigator.history,
    }).toEqual({
      back: true,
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
    const back = await navigator.back();

    expect({
      back: back.ok,
      factories: seen.factories,
      kept: navigator.kept,
      history: navigator.history,
      state: first.state,
    }).toEqual({ back: true, factories: 2, kept: 0, history: ["Town"], state: "active" });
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

  it("a never-settling scene:wake listener does not block back", async () => {
    const { engine, navigator } = await town("F");
    const heard: Array<[string, number]> = [];
    engine.hooks.hook("scene:wake", (name, entities) => {
      heard.push([name, entities.size]);
      return new Promise<void>(() => {});
    });

    await navigator.push("House");
    const back = await navigator.back();

    expect({ back: back.ok, heard }).toEqual({ back: true, heard: [["Town", 0]] });
  });

  it("a failed push tells scene:wake when the rollback wakes the scene", async () => {
    const broken = defineScene("Broken", () => {
      onEnter(() => {
        throw new Error("Broken refused");
      });
    });
    const { engine, navigator } = await town("D", broken);
    const heard: Array<[string, number]> = [];
    engine.hooks.hook("scene:wake", (name, entities) => void heard.push([name, entities.size]));

    await rejectionOf(navigator.push("Broken"));

    expect(heard).toEqual([["Town", 0]]);
  });

  it("stop after a wake runs the cleanups once", async () => {
    const engine = await boot();
    let cleanups = 0;
    let factories = 0;
    const Town = defineScene(
      "Town",
      () => {
        factories++;
        onCleanup(() => void cleanups++);
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);

    await navigator.push("House");
    await navigator.back();
    const woken = cleanups;
    await engine.stop();

    expect({ woken, cleanups, factories }).toEqual({ woken: 0, cleanups: 1, factories: 1 });
  });

  it("an onEnter that throws on the wake rolls back to House", async () => {
    const engine = await boot();
    let factories = 0;
    const errors: string[] = [];
    engine.hooks.hook("scene:error", (event) => void errors.push(event.scene));
    const Town = defineScene(
      "Town",
      () => {
        factories++;
        onEnter((_params, info) => {
          if (info?.fresh === false) throw new Error("Town refused the wake");
        });
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    await navigator.push("House");

    const failure = await rejectionOf(navigator.back());
    const afterFailure = {
      message: failure instanceof Error ? failure.message : failure,
      errors: [...errors],
      current: navigator.current,
      history: navigator.history,
      kept: navigator.kept,
    };
    const again = await navigator.back();

    expect({ afterFailure, again: again.ok, factories }).toEqual({
      afterFailure: {
        message: "Town refused the wake",
        errors: ["Town"],
        current: "House",
        history: ["Town", "House"],
        kept: 0,
      },
      again: true,
      factories: 2,
    });
  });
});
