/** @file A cover touches one engine only; a failed overlay or leave keeps it right. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Prefab = definePrefab([{ def: stubValue("CoverEnginesHp"), defaults: { value: 1 } }]);
const modal = { overlay: "modal" } as const;
const Broken = defineScene(
  "Broken",
  () =>
    onEnter(() => {
      throw new Error("the overlay cannot open");
    }),
  modal,
);

/** Start a `Level` (one actor, one system) on `engine`. `tag` keeps definitions apart. */
async function world(engine: GwenEngine, tag: string) {
  const seen = {
    updates: 0,
    inFrame: [] as boolean[],
    scene: null as IGwenScope | null,
    actor: null as IGwenScope | null,
  };
  const Thing = defineActor(`CoverEnginesThing${tag}`, Prefab, () => {
    seen.actor = getCurrentScope();
    useHook("engine:update", () => seen.updates++);
  });
  await engine.use(Thing._plugin);
  const Probe = defineSystem(`CoverEnginesProbe${tag}`, () =>
    onUpdate(() => seen.inFrame.push(getCurrentScope() === seen.scene)),
  );
  const Level = defineScene("Level", () => {
    seen.scene = getCurrentScope();
    useSystem(Probe());
    const thing = useActor(Thing);
    onEnter(() => void thing.spawn());
  });
  await startScenes(
    engine,
    manifestOf(
      Level,
      defineScene("Pause", () => {}, modal),
      Broken,
    ),
    "Level",
  );
  await engine.advance(1 / 60);
  return seen;
}

describe("scene cover on two engines and on failures", () => {
  it("a modal on one engine leaves the other engine running", async () => {
    const [engineA, engineB] = [await boot(), await boot()];
    const [a, b] = [await world(engineA, "A"), await world(engineB, "B")];
    const hooksB = b.actor?.hookCount;
    const [baseA, baseB] = [a.updates, b.updates];

    await navigatorOf(engineA).push("Pause");
    for (let frame = 0; frame < 3; frame++) {
      await engineA.advance(1 / 60);
      await engineB.advance(1 / 60);
    }

    expect({
      updatesA: a.updates - baseA,
      updatesB: b.updates - baseB,
      stateB: [b.scene?.state, b.actor?.state],
      hooksB: b.actor?.hookCount === hooksB,
      currentInFrameB: b.inFrame.every(Boolean),
      currentOutside: getCurrentScope(),
    }).toEqual({
      updatesA: 0,
      updatesB: 3,
      stateB: ["active", "active"],
      hooksB: true,
      currentInFrameB: true,
      currentOutside: null,
    });
  });

  it("failed overlay and failed leave keep the cover right", async () => {
    const engine = await boot();
    const level = await world(engine, "F");
    const changes: string[] = [];
    level.scene?.onStateChange((state, previous) => changes.push(`${previous}>${state}`));
    const navigator = navigatorOf(engine);
    const framesUpdated = async (): Promise<number> => {
      const from = level.updates;
      for (let frame = 0; frame < 3; frame++) await engine.advance(1 / 60);
      return level.updates - from;
    };

    await navigator.push("Pause");
    const rejected = await rejectionOf(navigator.push("Broken"));
    const failedOpen = [
      rejected instanceof Error,
      level.scene?.state,
      [...changes],
      await framesUpdated(),
    ];
    const off = engine.hooks.hook("scene:beforeLeave", () => {
      throw new Error("the leave hook fails");
    });
    const gate = await rejectionOf(navigator.back());
    off();

    expect({
      gate: gate instanceof Error ? gate.message : gate,
      failedOpen,
      state: level.scene?.state,
      changes,
      updates: await framesUpdated(),
    }).toEqual({
      gate: "the leave hook fails",
      failedOpen: [true, "covered", ["active>covered"], 0],
      state: "active",
      changes: ["active>covered", "covered>active"],
      updates: 3,
    });
  });
});
