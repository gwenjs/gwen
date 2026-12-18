/**
 * @file Covering a scene halts what it owns: its systems and actors stop updating, keep rendering
 * and keep hearing events. Real engines, `startScenes`, `push` of a modal, `back()` and
 * `engine.advance`.
 */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { useHook } from "../../src/index.js";
import {
  defineActor,
  definePrefab,
  defineActorPool,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    /** A custom event of the cascade tests. */
    "cover:ping": () => void;
  }
}

afterEach(stopEngines);

/** How often each handler of one scope ran. */
interface Tally {
  before: number;
  update: number;
  render: number;
  ping: number;
}

function tally(): Tally {
  return { before: 0, update: 0, render: 0, ping: 0 };
}

/** Count the update, before-update, render and ping handlers of the current scope into `into`. */
function listen(into: Tally): void {
  useHook("engine:before-update", () => {
    into.before++;
  });
  useHook("engine:update", () => {
    into.update++;
  });
  useHook("engine:render", () => {
    into.render++;
  });
  useHook("cover:ping", () => {
    into.ping++;
  });
}

async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

const Hp = stubValue("CoverCascadeHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

describe("scene cover cascade", () => {
  it("a modal halts the system and actor of the level and events still arrive", async () => {
    const engine = await boot();
    const scene = tally();
    const system = tally();
    const actor = tally();
    const pooled = tally();
    const Thing = defineActor("CoverThing", Prefab, () => {
      listen(actor);
    });
    const Pooled = defineActor("CoverPooled", Prefab, () => {
      listen(pooled);
    });
    const PooledPool = defineActorPool(Pooled, { size: 2 });
    await engine.use(Thing._plugin);
    await engine.use(Pooled._plugin);
    await engine.use(PooledPool.plugin);
    const Probe = defineSystem("CoverProbe", () => {
      listen(system);
    });
    const Level = defineScene("Level", () => {
      listen(scene);
      useSystem(Probe());
      useActor(Thing).spawn();
      const pool = useActorPool(PooledPool);
      pool.release(pool.acquire());
    });
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    await frames(engine, 1);
    const ownTally = (): Record<string, Tally> => ({
      system: { ...system },
      actor: { ...actor },
      pooled: { ...pooled },
    });
    const start = ownTally();

    await frames(engine, 3);
    const before = ownTally();
    await navigatorOf(engine).push("Pause");
    await frames(engine, 3);
    await engine.hooks.callHook("cover:ping");
    const covered = ownTally();
    const sceneCovered = { ...scene };
    await navigatorOf(engine).back();
    await frames(engine, 3);
    const after = ownTally();

    const delta = (to: Tally, from: Tally): Tally => ({
      before: to.before - from.before,
      update: to.update - from.update,
      render: to.render - from.render,
      ping: to.ping - from.ping,
    });
    const steps = (of: string): Tally[] => [
      delta(before[of] ?? tally(), start[of] ?? tally()),
      delta(covered[of] ?? tally(), before[of] ?? tally()),
      delta(after[of] ?? tally(), covered[of] ?? tally()),
    ];
    const live = { before: 3, update: 3, render: 3, ping: 0 };
    expect({
      system: steps("system"),
      actor: steps("actor"),
      pooled: steps("pooled"),
      scenePing: sceneCovered.ping,
    }).toEqual({
      system: [live, { before: 0, update: 0, render: 3, ping: 1 }, live],
      actor: [live, { before: 0, update: 0, render: 3, ping: 1 }, live],
      pooled: [
        { before: 0, update: 0, render: 0, ping: 0 },
        { before: 0, update: 0, render: 0, ping: 0 },
        { before: 0, update: 0, render: 0, ping: 0 },
      ],
      scenePing: 1,
    });
  });
});
