/** @file A push that fails wakes the scene it slept; a stop destroys a sleeper once. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope, SceneExitInfo } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { onCleanup } from "../../src/index.js";
import { defineScene, onEnter, onExit } from "../../src/scene-entry.js";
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

describe("keepAlive wake", () => {
  it("a failed push wakes the sleeping scene", async () => {
    const engine = await boot();
    let factories = 0;
    const first: { scope: IGwenScope | null } = { scope: null };
    const Town = defineScene(
      "Town",
      () => {
        factories++;
        first.scope ??= getCurrentScope();
      },
      { keepAlive: true },
    );
    const Broken = defineScene("Broken", () => {
      onEnter(() => {
        throw new Error("Broken refused");
      });
    });
    await startScenes(engine, manifestOf(Town, Broken), "Town");
    const navigator = navigatorOf(engine);

    const failure = await rejectionOf(navigator.push("Broken"));

    expect({
      message: failure instanceof Error ? failure.message : failure,
      state: first.scope?.state,
      factories,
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

  it("an actor born while Town sleeps belongs to House", async () => {
    const engine = await boot();
    let owner: string | null = null;
    const Thing = defineActor("KeepWakeThing", Prefab, () => {
      owner = getCurrentScope()?.owner?.scene ?? null;
    });
    await engine.use(Thing._plugin);
    // The spawn runs from a hook of the engine, not of a scene: only the frame slot says whose it is.
    const hand: { spawn: (() => void) | null } = { spawn: null };
    engine.hooks.hook("engine:update", () => {
      hand.spawn?.();
      hand.spawn = null;
    });
    const House = defineScene("House", () => {
      const things = useActor(Thing);
      hand.spawn = () => void things.spawn();
    });
    const town: { scope: IGwenScope | null } = { scope: null };
    const Town = defineScene(
      "Town",
      () => {
        town.scope = getCurrentScope();
      },
      { keepAlive: true },
    );
    await startScenes(engine, manifestOf(Town, House), "Town");

    await navigatorOf(engine).push("House");
    await engine.advance(1 / 60);

    expect({ owner, town: town.scope?.state }).toEqual({ owner: "House", town: "asleep" });
  });
});
