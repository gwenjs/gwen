/** @file A modal halts what its scene owns; render and events still arrive. Real engines. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { useHook } from "../../src/index.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
} from "../../src/actor/index.js";
import { defineSystem } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    /** A custom event of the cascade tests. */
    "cover:ping": () => void;
  }
}

afterEach(stopEngines);

/** What one scope heard: before-update, update and render calls, then pings. */
type Heard = [number, number, number, number];

/** Count the four events on the current scope into `into`. */
function listen(into: Heard): void {
  useHook("engine:before-update", () => into[0]++);
  useHook("engine:update", () => into[1]++);
  useHook("engine:render", () => into[2]++);
  useHook("cover:ping", () => into[3]++);
}

const Prefab = definePrefab([{ def: stubValue("CoverCascadeHp"), defaults: { value: 1 } }]);

describe("scene cover cascade", () => {
  it("a modal halts the system and actor of the level and events still arrive", async () => {
    const engine = await boot();
    const zero = (): Heard => [0, 0, 0, 0];
    const heard = { scene: zero(), system: zero(), actor: zero(), pooled: zero() };
    const Thing = defineActor("CoverThing", Prefab, () => listen(heard.actor));
    const Pooled = defineActor("CoverPooled", Prefab, () => listen(heard.pooled));
    const PooledPool = defineActorPool(Pooled, { size: 2 });
    for (const plugin of [Thing._plugin, Pooled._plugin, PooledPool.plugin]) {
      await engine.use(plugin);
    }
    const Probe = defineSystem("CoverProbe", () => listen(heard.system));
    const Level = defineScene("Level", () => {
      listen(heard.scene);
      useSystem(Probe());
      const thing = useActor(Thing);
      onEnter(() => void thing.spawn());
      const pool = useActorPool(PooledPool);
      onEnter(() => pool.release(pool.acquire()));
    });
    const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
    await startScenes(engine, manifestOf(Level, Pause), "Level");
    const advance = async (count: number): Promise<void> => {
      for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
    };
    /** What each scope heard since the last call. */
    const take = (): typeof heard => {
      const out = structuredClone(heard);
      for (const counts of Object.values(heard)) counts.fill(0);
      return out;
    };
    await advance(1);
    take();

    await advance(3);
    const before = take();
    await navigatorOf(engine).push("Pause");
    await advance(3);
    await engine.hooks.callHook("cover:ping");
    const covered = take();
    await navigatorOf(engine).back();
    await advance(3);
    const after = take();

    const live: Heard = [3, 3, 3, 0];
    const frozen: Heard = [0, 0, 3, 1];
    const silent = zero();
    expect({ before, covered, after }).toEqual({
      before: { scene: live, system: live, actor: live, pooled: silent },
      covered: { scene: frozen, system: frozen, actor: frozen, pooled: silent },
      after: { scene: live, system: live, actor: live, pooled: silent },
    });
  });
});
