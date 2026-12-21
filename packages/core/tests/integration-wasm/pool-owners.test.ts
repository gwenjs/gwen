/**
 * An unscoped pool belongs to every scope that asked for it: `destroyAll()` runs when the last
 * owner is gone, and `acquire()` is refused only when no owner is live. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "../../src/actor/index";
import type { PoolOptions } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { defineZone, useZones } from "../../src/zone-entry.js";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const CODE = "CORE:ACTOR_SPAWN_AFTER_SCOPE_END";

const Tag = defineComponent({
  name: "PoolOwnersTag",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});
const prefab = definePrefab([{ def: Tag, defaults: { v: 0 } }]);

function poolAndActor(name: string, options: Omit<PoolOptions, "size"> = {}) {
  const Thing = defineActor(`${name}-thing`, prefab, () => ({}));
  return { Thing, definition: defineActorPool(Thing, { ...options, size: 8 }) };
}
function poolOf(name: string, options: Omit<PoolOptions, "size"> = {}) {
  return poolAndActor(name, options).definition;
}
type PoolDefinition = ReturnType<typeof poolOf>;

function ask(definition: PoolDefinition) {
  return useActorPool(definition);
}
type PoolHandle = ReturnType<typeof ask>;

/** What a call produced: the code, the reason and the scope name of its error, or `no throw`. */
interface Outcome {
  code: unknown;
  reason: unknown;
  scope: unknown;
}

const NO_THROW: Outcome = { code: "no throw", reason: undefined, scope: undefined };

function refusal(fn: () => unknown): Outcome {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof GwenError))
      return { code: String(error), reason: undefined, scope: undefined };
    return {
      code: error.code,
      reason: "reason" in error ? error.reason : undefined,
      scope: "scope" in error ? error.scope : undefined,
    };
  }
  return NO_THROW;
}

interface Booted {
  handle: RealEngineHandle;
  nav: GwenSceneNavigator;
}

async function boot(scenes: SceneFactory[]): Promise<Booted> {
  const first = scenes[0];
  if (first === undefined) throw new Error("no scene");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  let booted = false;
  try {
    await handle.advance(0, STEP);
    await startScenes(
      handle.engine,
      (registry) => {
        for (const scene of scenes) registry.register(scene);
      },
      first.sceneName,
    );
    const nav = handle.engine.tryInject("scenes");
    if (nav === undefined) throw new Error("no navigator");
    booted = true;
    return { handle, nav };
  } finally {
    // A boot that failed releases its engine; a booted one is released by the caller.
    if (!booted) await handle.dispose();
  }
}

/** Boots a real engine on `scenes` (the first one starts), runs `body`, disposes the engine in `finally`. */
async function withScenes<T>(
  scenes: SceneFactory[],
  body: (booted: Booted) => Promise<T>,
): Promise<T> {
  const booted = await boot(scenes);
  try {
    return await body(booted);
  } finally {
    await booted.handle.dispose();
  }
}

function acquire(handle: RealEngineHandle, pool: PoolHandle): EntityId {
  return handle.engine.run(() => pool.acquire());
}

function entities(handle: RealEngineHandle): number {
  return handle.engine.getStats().entityCount;
}

function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error("the scene built nothing");
  return item;
}

describe("an unscoped pool and the scopes that ask for it", () => {
  it("probe A: a pool shared by a kept scene and a pushed scene still acquires after the pushed scene left", async () => {
    const Pool = poolOf("po-a1");
    const town: PoolHandle[] = [];
    const Town = defineScene("PoolOwnersA1Town", () => void town.push(ask(Pool)), {
      keepAlive: true,
    });
    const House = defineScene("PoolOwnersA1House", () => void ask(Pool));
    await withScenes([Town, House], async ({ handle, nav }) => {
      const pool = first(town);
      const a = acquire(handle, pool);
      await nav.push("PoolOwnersA1House", {});
      await handle.advance(1, STEP);
      await nav.back();
      await handle.advance(1, STEP);
      const again = refusal(() => acquire(handle, pool));
      expect({ again, a: handle.engine.isAlive(a) }).toEqual({ again: NO_THROW, a: true });
    });
  });

  it("a kept scene's pooled actor survives a pushed scene that uses the same pool", async () => {
    const Pool = poolOf("po-a2");
    const town: PoolHandle[] = [];
    const Town = defineScene("PoolOwnersA2Town", () => void town.push(ask(Pool)), {
      keepAlive: true,
    });
    const House = defineScene("PoolOwnersA2House", () => void ask(Pool));
    await withScenes([Town, House], async ({ handle, nav }) => {
      const a = acquire(handle, first(town));
      const alive: boolean[] = [];
      for (let trip = 0; trip < 2; trip += 1) {
        await nav.push("PoolOwnersA2House", {});
        await handle.advance(1, STEP);
        await nav.back();
        await handle.advance(1, STEP);
        alive.push(handle.engine.isAlive(a));
      }
      expect(alive).toEqual([true, true]);
    });
  });

  it("acquire after the only owner scene left throws reason disposed and creates nothing", async () => {
    const Pool = poolOf("po-a3");
    const owner: PoolHandle[] = [];
    const Solo = defineScene("PoolOwnersA3Solo", () => void owner.push(ask(Pool)));
    const Other = defineScene("PoolOwnersA3Other", () => {});
    await withScenes([Solo, Other], async ({ handle, nav }) => {
      const pool = first(owner);
      await nav.replace("PoolOwnersA3Other", {});
      await handle.advance(1, STEP);
      const before = entities(handle);
      const firstCall = refusal(() => acquire(handle, pool));
      const secondCall = refusal(() => acquire(handle, pool));
      expect({ firstCall, secondCall, created: entities(handle) - before }).toEqual({
        firstCall: { code: CODE, reason: "disposed", scope: "PoolOwnersA3Solo" },
        secondCall: { code: CODE, reason: "disposed", scope: "PoolOwnersA3Solo" },
        created: 0,
      });
    });
  });

  it("acquire while the only owner sleeps throws reason asleep, then succeeds after back", async () => {
    const Pool = poolOf("po-a4");
    const town: PoolHandle[] = [];
    const Town = defineScene("PoolOwnersA4Town", () => void town.push(ask(Pool)), {
      keepAlive: true,
    });
    const House = defineScene("PoolOwnersA4House", () => {});
    await withScenes([Town, House], async ({ handle, nav }) => {
      const pool = first(town);
      await nav.push("PoolOwnersA4House", {});
      await handle.advance(1, STEP);
      const before = entities(handle);
      const asleep = refusal(() => acquire(handle, pool));
      const created = entities(handle) - before;
      await nav.back();
      await handle.advance(1, STEP);
      const awake = refusal(() => acquire(handle, pool));
      expect({ asleep, created, awake }).toEqual({
        asleep: { code: CODE, reason: "asleep", scope: "PoolOwnersA4Town" },
        created: 0,
        awake: NO_THROW,
      });
    });
  });

  it("a pushed owner acquires while the kept owner sleeps and the kept owner's actor survives", async () => {
    const Pool = poolOf("po-a5");
    const town: PoolHandle[] = [];
    const Town = defineScene("PoolOwnersA5Town", () => void town.push(ask(Pool)), {
      keepAlive: true,
    });
    const house: PoolHandle[] = [];
    const House = defineScene("PoolOwnersA5House", () => void house.push(ask(Pool)));
    await withScenes([Town, House], async ({ handle, nav }) => {
      const a = acquire(handle, first(town));
      await nav.push("PoolOwnersA5House", {});
      await handle.advance(1, STEP);
      const fromHouse = refusal(() => acquire(handle, first(house)));
      await nav.back();
      await handle.advance(1, STEP);
      expect({ fromHouse, a: handle.engine.isAlive(a) }).toEqual({ fromHouse: NO_THROW, a: true });
    });
  });

  it("a zone that asks for the scene's pool does not end the scene's ownership on unload", async () => {
    const Pool = poolOf("po-a6");
    const scene: PoolHandle[] = [];
    const focus = { x: 0, y: 0 };
    const Zone = defineZone("po-a6-zone", {
      area: { x: 0, y: 0, width: 10, height: 10 },
      setup() {
        ask(Pool);
      },
    });
    const Scene = defineScene("PoolOwnersA6Scene", () => {
      scene.push(ask(Pool));
      useZones([Zone], { focus: () => focus, loadDistance: 50 });
    });
    await withScenes([Scene], async ({ handle }) => {
      const pool = first(scene);
      const a = acquire(handle, pool);
      const trips: { acquire: Outcome; a: boolean }[] = [];
      for (let trip = 0; trip < 2; trip += 1) {
        focus.x = 0;
        await handle.advance(4, STEP);
        focus.x = 5000;
        await handle.advance(6, STEP);
        trips.push({ acquire: refusal(() => acquire(handle, pool)), a: handle.engine.isAlive(a) });
      }
      expect(trips).toEqual([
        { acquire: NO_THROW, a: true },
        { acquire: NO_THROW, a: true },
      ]);
    });
  });

  it("owners on engine A do not change engine B's guard or destroyAll", async () => {
    const Pool = poolOf("po-a7");
    const pools: PoolHandle[] = [];
    const Solo = defineScene("PoolOwnersA7Solo", () => void pools.push(ask(Pool)));
    const Other = defineScene("PoolOwnersA7Other", () => {});
    const engineA = await boot([Solo, Other]);
    try {
      const engineB = await boot([Solo, Other]);
      try {
        const [poolA, poolB] = pools;
        if (poolA === undefined || poolB === undefined) throw new Error("a scene built nothing");
        const b = acquire(engineB.handle, poolB);
        await engineA.nav.replace("PoolOwnersA7Other", {});
        await engineA.handle.advance(1, STEP);
        const onA = refusal(() => acquire(engineA.handle, poolA));
        const onB = refusal(() => acquire(engineB.handle, poolB));
        expect({ onA, onB, b: engineB.handle.engine.isAlive(b) }).toEqual({
          onA: { code: CODE, reason: "disposed", scope: "PoolOwnersA7Solo" },
          onB: NO_THROW,
          b: true,
        });
      } finally {
        await engineB.handle.dispose();
      }
    } finally {
      await engineA.handle.dispose();
    }
  });

  it("a global pool and a pool with no scope are never refused while the unscoped pool is", async () => {
    const Unscoped = poolOf("po-a8-unscoped");
    const Global = poolOf("po-a8-global", { scope: "global" });
    const { Thing: NoScopeActor, definition: NoScope } = poolAndActor("po-a8-none");
    const owner: PoolHandle[] = [];
    const global: PoolHandle[] = [];
    const Solo = defineScene("PoolOwnersA8Solo", () => {
      owner.push(ask(Unscoped));
      global.push(ask(Global));
    });
    const Other = defineScene("PoolOwnersA8Other", () => {});
    await withScenes([Solo, Other], async ({ handle, nav }) => {
      const unscoped = first(owner);
      const globalPool = first(global);
      await handle.engine.use(NoScopeActor._plugin);
      await handle.engine.use(NoScope.plugin);
      const none = handle.engine.run(() => ask(NoScope));
      await nav.replace("PoolOwnersA8Other", {});
      await handle.advance(1, STEP);
      expect({
        unscoped: refusal(() => acquire(handle, unscoped)),
        global: refusal(() => acquire(handle, globalPool)),
        none: refusal(() => acquire(handle, none)),
      }).toEqual({
        unscoped: { code: CODE, reason: "disposed", scope: "PoolOwnersA8Solo" },
        global: NO_THROW,
        none: NO_THROW,
      });
    });
  });
});
