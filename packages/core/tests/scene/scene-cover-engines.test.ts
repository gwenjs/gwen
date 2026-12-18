/**
 * @file A cover touches one engine only, and a failed overlay or a failed leave keeps the cover
 * right. Real engines, `startScenes`, `push`, `back` and `engine.advance`.
 */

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

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

const Prefab = definePrefab([{ def: stubValue("CoverEnginesHp"), defaults: { value: 1 } }]);

/** What one engine's `Level` kept: its actor updates and its scopes. */
interface World {
  updates: number;
  inFrame: boolean[];
  scene: IGwenScope | null;
  actor: IGwenScope | null;
}

/** Install a `Level` with one actor and one system on `engine`. `tag` keeps definitions apart. */
async function world(engine: GwenEngine, tag: string): Promise<World> {
  const seen: World = { updates: 0, inFrame: [], scene: null, actor: null };
  const Thing = defineActor(`CoverEnginesThing${tag}`, Prefab, () => {
    seen.actor = getCurrentScope();
    useHook("engine:update", () => {
      seen.updates++;
    });
  });
  await engine.use(Thing._plugin);
  const Probe = defineSystem(`CoverEnginesProbe${tag}`, () => {
    onUpdate(() => {
      seen.inFrame.push(getCurrentScope() === seen.scene);
    });
  });
  await startScenes(
    engine,
    manifestOf(
      defineScene("Level", () => {
        seen.scene = getCurrentScope();
        useSystem(Probe());
        useActor(Thing).spawn();
      }),
      defineScene("Pause", () => {}, { overlay: "modal" }),
      defineScene(
        "Broken",
        () => {
          onEnter(() => {
            throw new Error("the overlay cannot open");
          });
        },
        { overlay: "modal" },
      ),
    ),
    "Level",
  );
  return seen;
}

describe("scene cover on two engines and on failures", () => {
  it("a modal on one engine leaves the other engine running", async () => {
    const engineA = await boot();
    const engineB = await boot();
    const a = await world(engineA, "A");
    const b = await world(engineB, "B");
    await frames(engineA, 1);
    await frames(engineB, 1);
    const hooksB = b.actor?.hookCount;
    const baseA = a.updates;
    const baseB = b.updates;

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
    level.scene?.onStateChange((state, previous) => {
      changes.push(`${previous}>${state}`);
    });
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    const rejected = await rejectionOf(navigator.push("Broken"));
    const coveredFrom = level.updates;
    await frames(engine, 3);
    const afterFailedOpen = {
      rejected: rejected instanceof Error,
      state: level.scene?.state,
      changes: [...changes],
      updates: level.updates - coveredFrom,
    };
    const off = engine.hooks.hook("scene:beforeLeave", () => {
      throw new Error("the leave hook fails");
    });
    await rejectionOf(navigator.back());
    off();
    const base = level.updates;
    await frames(engine, 3);

    expect({
      afterFailedOpen,
      state: level.scene?.state,
      changes,
      updates: level.updates - base,
    }).toEqual({
      afterFailedOpen: {
        rejected: true,
        state: "covered",
        changes: ["active>covered"],
        updates: 0,
      },
      state: "active",
      changes: ["active>covered", "covered>active"],
      updates: 3,
    });
  });
});
