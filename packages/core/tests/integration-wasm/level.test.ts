/**
 * The active actors of a pool with no `scope` end with the level that is left, also when the level
 * entered asks for the same pool. Real WASM, public API, real navigation.
 */
import { describe, expect, it } from "vitest";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPlugin, GwenSceneNavigator } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
} from "../../src/actor/index";
import type { ActorPool, ActorPoolDefinition, PoolOptions } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import { defineScene, onEnter, onExit, onPreload, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { deny } from "../../src/scene/index";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { defineSystem } from "../../src/system/index";
import { defineZone, useZones } from "../../src/zone-entry.js";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const Tag = defineComponent({ name: "LevelTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const prefab = definePrefab([{ def: Tag, defaults: { v: 0 } }]);

type Handle = ActorPool<void, unknown>;
type Definition = ActorPoolDefinition<void, unknown>;

let serial = 0;
/** A name no other test of this file uses. */
const unique = (name: string): string => `level-${name}-${(serial += 1)}`;

/** A pool of its own actor. `setup` runs in each actor factory. */
function bullets(options: Omit<PoolOptions, "size"> = {}, setup: () => void = () => {}) {
  const seen = { destroyed: 0 };
  const Bullet = defineActor(unique("bullet"), prefab, () => {
    setup();
    onDestroy(() => void (seen.destroyed += 1));
    return {};
  });
  const Pool: Definition = defineActorPool(Bullet, { ...options, size: 32 });
  return { Bullet, Pool, seen };
}

/** A scene that asks for `pools`, then runs `enter` with their handles. */
function level(
  pools: readonly Definition[],
  enter: (handles: Handle[]) => void | Promise<void> = () => {},
  options?: Parameters<typeof defineScene>[2],
): SceneFactory {
  const factory = (): void => {
    const handles = pools.map((pool) => useActorPool(pool));
    onEnter(() => enter(handles));
  };
  return defineScene(unique("scene"), factory, options);
}

function at<T>(items: readonly T[], index = 0): T {
  const item = items[index];
  if (item === undefined) throw new Error(`nothing at ${index}`);
  return item;
}

/** A promise the test resolves. */
function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => void (resolve = done));
  return { promise, resolve };
}

const fill = (pool: Handle, count: number): EntityId[] =>
  Array.from({ length: count }, () => pool.acquire());

const active = (pool: Handle): number => pool.stats().active;

interface Run {
  handle: RealEngineHandle;
  nav: GwenSceneNavigator;
  alive(ids: readonly EntityId[]): number;
}

/** Boots `scenes` (the first starts) after `before`, runs `body` and releases the engine. */
async function play(
  scenes: readonly SceneFactory[],
  body: (run: Run) => Promise<void>,
  before: readonly GwenPlugin[] = [],
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 128 });
  try {
    await handle.advance(0, STEP);
    for (const plugin of before) await handle.engine.use(plugin);
    await startScenes(
      handle.engine,
      (registry) => {
        for (const scene of scenes) registry.register(scene);
      },
      at(scenes).sceneName,
    );
    const nav = handle.engine.tryInject("scenes");
    if (nav === undefined) throw new Error("no navigator");
    const alive = (ids: readonly EntityId[]): number =>
      ids.filter((id) => handle.engine.isAlive(id)).length;
    await body({ handle, nav, alive });
  } finally {
    await handle.dispose();
  }
}

describe("a pool with no scope and the level that is left", () => {
  it("replace", async () => {
    const { Pool, seen } = bullets();
    let ids: EntityId[] = [];
    let exit = -1;
    let entered = -1;
    let pool: Handle | undefined;
    const A = defineScene(unique("scene"), () => {
      const own = useActorPool(Pool);
      pool = own;
      onEnter(() => void (ids = fill(own, 5)));
      onExit(() => void (exit = active(own)));
    });
    const B = level([Pool], ([own]) => void (entered = own === undefined ? -1 : active(own)));
    await play([A, B], async ({ handle, nav, alive }) => {
      await nav.replace(B.sceneName, {});
      await handle.advance(1, STEP);
      expect({ exit, entered, alive: alive(ids), destroyed: seen.destroyed }).toEqual({
        exit: 5,
        entered: 0,
        alive: 0,
        destroyed: 5,
      });
      expect(pool === undefined ? -1 : active(pool)).toBe(0);
    });
  });

  it("back", async () => {
    const { Pool } = bullets();
    const entered: number[] = [];
    const scene = () =>
      level([Pool], (handles) => {
        entered.push(active(at(handles)));
        fill(at(handles), 5);
      });
    const A = scene();
    const B = scene();
    await play([A, B], async ({ handle, nav }) => {
      await nav.push(B.sceneName, {});
      await handle.advance(1, STEP);
      await nav.back();
      await handle.advance(1, STEP);
      expect(entered).toEqual([0, 0, 0]);
    });
  });

  it("overlays", async () => {
    const { Pool } = bullets();
    let pool: Handle | undefined;
    let entered = -1;
    const A = level([Pool], (handles) => {
      pool = at(handles);
      fill(pool, 5);
    });
    const Modal = level([Pool], () => {}, { overlay: "modal" });
    const Passthrough = level([Pool], () => {}, { overlay: "passthrough" });
    const B = level([Pool], (handles) => void (entered = active(at(handles))));
    await play([A, Modal, Passthrough, B], async ({ handle, nav }) => {
      const during: number[] = [];
      for (const overlay of [Modal, Passthrough]) {
        for (const move of [() => nav.push(overlay.sceneName, {}), () => nav.back()]) {
          await move();
          await handle.advance(1, STEP);
          during.push(pool === undefined ? -1 : active(pool));
        }
      }
      await nav.push(Modal.sceneName, {});
      await nav.replace(B.sceneName, {});
      expect({ during, entered }).toEqual({ during: [5, 5, 5, 5], entered: 0 });
    });
  });

  it("systems", async () => {
    const { Bullet, Pool } = bullets();
    const handles: Handle[] = [];
    let entered = -1;
    const system = () =>
      defineSystem(unique("system"), () => void handles.push(useActorPool(Pool)));
    const SA = system();
    const SB = system();
    const A = defineScene(unique("scene"), () => {
      useSystem(SA());
      onEnter(() => void fill(at(handles), 5));
    });
    const B = defineScene(unique("scene"), () => {
      useSystem(SB());
      onEnter(() => void (entered = active(at(handles))));
    });
    await play(
      [A, B],
      async ({ nav }) => {
        await nav.replace(B.sceneName, {});
        expect(entered).toBe(0);
      },
      [Bullet._plugin, Pool.plugin],
    );
  });

  it("zone", async () => {
    const { Bullet, Pool } = bullets();
    let zonePool: Handle | undefined;
    let entered = -1;
    const Zone = defineZone(unique("zone"), {
      area: { x: 0, y: 0, width: 10, height: 10 },
      setup() {
        zonePool = useActorPool(Pool);
      },
    });
    const A = defineScene(unique("scene"), () => {
      useZones([Zone], { focus: () => ({ x: 0, y: 0 }), loadDistance: 50 });
    });
    const B = level([Pool], (handles) => void (entered = active(at(handles))));
    await play(
      [A, B],
      async ({ handle, nav }) => {
        await handle.advance(4, STEP);
        const pool = zonePool;
        if (pool === undefined) throw new Error("the zone did not load");
        handle.engine.run(() => fill(pool, 5));
        await nav.replace(B.sceneName, {});
        expect(entered).toBe(0);
      },
      [Bullet._plugin, Pool.plugin],
    );
  });

  it("self", async () => {
    const entered: number[] = [];
    for (const late of [false, true]) {
      for (const asks of [false, true]) {
        const self: { Pool?: Definition } = {};
        const { Pool } = bullets({}, () => {
          if (self.Pool !== undefined) useActorPool(self.Pool);
        });
        self.Pool = Pool;
        let pool: Handle | undefined;
        const A = level([Pool], async (handles) => {
          pool = at(handles);
          if (late) await Promise.resolve();
          fill(pool, 5);
        });
        const B = level(asks ? [Pool] : [], () => {
          entered.push(pool === undefined ? -1 : active(pool));
        });
        await play([A, B], async ({ nav }) => void (await nav.replace(B.sceneName, {})));
      }
    }
    // Acquired outside any scene: the actors are no owner, so one that ends ends only itself.
    const self: { Pool?: Definition } = {};
    const { Bullet, Pool } = bullets({}, () => {
      if (self.Pool !== undefined) useActorPool(self.Pool);
    });
    self.Pool = Pool;
    let left = -1;
    await play(
      [level([])],
      async ({ handle }) => {
        const pool = handle.engine.run(() => useActorPool(Pool));
        const ids = handle.engine.run(() => fill(pool, 5));
        handle.engine.destroyEntity(at(ids));
        await handle.advance(1, STEP);
        left = active(pool);
      },
      [Bullet._plugin, Pool.plugin],
    );
    expect({ entered, left }).toEqual({ entered: [0, 0, 0, 0], left: 4 });
  });

  it("onPreload", async () => {
    const unscoped = bullets();
    const global = bullets({ scope: "global" });
    const early: EntityId[] = [];
    const counts: number[] = [];
    const pools = [unscoped.Pool, global.Pool];
    const A = level(pools, (handles) => void fill(at(handles), 5));
    const B = defineScene(unique("scene"), () => {
      const own = useActorPool(unscoped.Pool);
      const kept = useActorPool(global.Pool);
      onPreload(() => void early.push(own.acquire(), kept.acquire()));
      onEnter(() => void counts.push(active(own), active(kept)));
    });
    await play([A, B], async ({ handle, nav }) => {
      await nav.replace(B.sceneName, {});
      const alive = early.map((id) => handle.engine.isAlive(id));
      expect({ alive, counts }).toEqual({ alive: [false, true], counts: [0, 1] });
    });
  });

  it("acquires", async () => {
    const { Pool } = bullets();
    let pool: Handle | undefined;
    let ids: EntityId[] = [];
    const A = level([Pool], (handles) => void fill(at(handles), 5));
    const B = level([Pool], (handles) => {
      pool = at(handles);
      ids = fill(pool, 3);
    });
    await play([A, B], async ({ handle, nav, alive }) => {
      await nav.replace(B.sceneName, {});
      await handle.advance(2, STEP);
      expect([pool === undefined ? -1 : active(pool), alive(ids)]).toEqual([3, 3]);
    });
  });

  it("owner ends", async () => {
    const { Pool } = bullets();
    const Turret = defineActor(unique("turret"), prefab, () => {
      useActorPool(Pool);
      return {};
    });
    let seen: number[] = [];
    const A = defineScene(unique("scene"), () => {
      const own = useActorPool(Pool);
      const turret = useActor(Turret);
      onEnter(() => {
        turret.spawn();
        fill(own, 5);
      });
    });
    const B = defineScene(unique("scene"), () => {
      const own = useActorPool(Pool);
      const turret = useActor(Turret);
      let ids: EntityId[] = [];
      onEnter(() => {
        ids = fill(own, 2);
        turret.despawn(turret.spawn());
        seen = [active(own), ids.length];
      });
    });
    await play([A, B], async ({ handle, nav }) => {
      await nav.replace(B.sceneName, {});
      await handle.advance(1, STEP);
      expect(seen).toEqual([2, 2]);
    });
  });

  it("retry", async () => {
    const { Pool } = bullets();
    const entered: number[] = [];
    const scene = () =>
      level([Pool], (handles) => {
        entered.push(active(at(handles)));
        fill(at(handles), 5);
      });
    const A = scene();
    const B = scene();
    await play([A, B], async ({ handle, nav }) => {
      await nav.replace(A.sceneName, {});
      await handle.advance(1, STEP);
      await nav.replace(B.sceneName, {});
      expect(entered).toEqual([0, 0, 0]);
    });
  });

  it("refused", async () => {
    const { Pool } = bullets();
    let pool: Handle | undefined;
    let entered = -1;
    const A = level([Pool], (handles) => {
      pool = at(handles);
      fill(pool, 5);
    });
    const Denied = level([Pool], () => {}, { canEnter: () => deny("no") });
    const Failing = defineScene(unique("scene"), () => {
      useActorPool(Pool);
      onPreload(() => {
        throw new Error("preload failed");
      });
    });
    const B = level([Pool], (handles) => void (entered = active(at(handles))));
    await play([A, Denied, Failing, B], async ({ nav }) => {
      const denied = await nav.replace(Denied.sceneName, {});
      const afterDenied = pool === undefined ? -1 : active(pool);
      await expect(nav.replace(Failing.sceneName, {})).rejects.toMatchObject({
        code: "CORE:SCENE_PRELOAD_FAILED",
      });
      const afterFailed = pool === undefined ? -1 : active(pool);
      await nav.replace(B.sceneName, {});
      expect({ ok: denied.ok, afterDenied, afterFailed, entered }).toEqual({
        ok: false,
        afterDenied: 5,
        afterFailed: 5,
        entered: 0,
      });
    });
  });

  it("superseded", async () => {
    const { Pool } = bullets();
    let during = -1;
    let entered = -1;
    const gate = deferred();
    const preloading = deferred();
    const A = level([Pool], (handles) => void fill(at(handles), 5));
    const Slow = defineScene(unique("scene"), () => {
      useActorPool(Pool);
      onPreload(() => {
        preloading.resolve();
        return gate.promise;
      });
    });
    const Winner = defineScene(unique("scene"), () => {
      const own = useActorPool(Pool);
      onPreload(() => void (during = active(own)));
      onEnter(() => void (entered = active(own)));
    });
    await play([A, Slow, Winner], async ({ nav }) => {
      const first = nav.replace(Slow.sceneName, {});
      await preloading.promise;
      const second = nav.replace(Winner.sceneName, {});
      gate.resolve();
      expect(await first).toEqual({ ok: false, reason: "superseded" });
      await second;
      expect({ during, entered }).toEqual({ during: 5, entered: 0 });
    });
  });

  it("kept", async () => {
    const shared = bullets();
    const other = bullets();
    let pools: Handle[] = [];
    const both = [shared.Pool, other.Pool];
    const Kept = level([shared.Pool], (handles) => void fill(at(handles), 2), { keepAlive: true });
    const A = level(both, (handles) => {
      pools = handles;
      fill(at(handles), 2);
      fill(at(handles, 1), 3);
    });
    const B = level(both);
    await play([Kept, A, B], async ({ nav }) => {
      await nav.push(A.sceneName, {});
      await nav.replace(B.sceneName, {});
      expect(pools.map(active)).toEqual([4, 0]);
    });
  });

  it("clear history", async () => {
    const { Pool } = bullets();
    let pool: Handle | undefined;
    let entered = -1;
    const Held = defineSystem(unique("system"), () => void useActorPool(Pool));
    const Kept = defineScene(unique("scene"), () => void useSystem(Held()), { keepAlive: true });
    const A = level([Pool]);
    const B = level([Pool], (handles) => {
      pool = at(handles);
      fill(pool, 5);
    });
    const C = level([Pool], (handles) => void (entered = active(at(handles))));
    await play([Kept, A, B, C], async ({ handle, nav }) => {
      await nav.push(A.sceneName, {});
      await nav.replace(B.sceneName, {}, { clearHistory: true });
      await handle.advance(1, STEP);
      const afterClear = pool === undefined ? -1 : active(pool);
      const sleeping = [...nav.sleeping];
      await nav.replace(C.sceneName, {});
      expect({ afterClear, sleeping, entered }).toEqual({
        afterClear: 5,
        sleeping: [],
        entered: 0,
      });
    });
  });

  it.runIf(__GWEN_DEV__)("hot swap", async () => {
    const { Pool } = bullets();
    const entered: number[] = [];
    let next = -1;
    const name = unique("swapped");
    const version = () =>
      defineScene(name, () => {
        const own = useActorPool(Pool);
        onEnter(() => {
          entered.push(active(own));
          fill(own, 5);
        });
      });
    const A = version();
    const B = level([Pool], (handles) => void (next = active(at(handles))));
    await play([A, B], async ({ nav }) => {
      await hotReplaceScene(A, version());
      await nav.replace(B.sceneName, {});
      expect({ entered, next }).toEqual({ entered: [0, 0], next: 0 });
    });
  });

  it("keeping", async () => {
    const results: number[][] = [];
    for (const end of [false, true]) {
      const global = bullets({ scope: "global" });
      const custom = bullets({ scope: { onMount() {}, onUnmount() {} } });
      const plugin = bullets();
      const unscoped = bullets();
      const pools = [global.Pool, custom.Pool, plugin.Pool, unscoped.Pool];
      const Keeper = definePlugin(() => ({
        name: unique("keeper"),
        setup: () => void useActorPool(plugin.Pool),
      }));
      const A = defineScene(unique("scene"), () => {
        const handles = pools.map((pool) => useActorPool(pool));
        onEnter(() => void handles.forEach((pool) => fill(pool, 5)));
        onExit(() => {
          if (end) handles.slice(0, 3).forEach((pool) => pool.destroyAll());
        });
      });
      const B = level(pools, (handles) => void results.push(handles.map(active)));
      await play([A, B], async ({ nav }) => void (await nav.replace(B.sceneName, {})), [
        plugin.Bullet._plugin,
        plugin.Pool.plugin,
        Keeper(),
      ]);
    }
    expect(results).toEqual([
      [5, 5, 5, 0],
      [0, 0, 0, 0],
    ]);
  });

  it("failed enter", async () => {
    const asked = bullets();
    const kept = bullets({}, () => void useActorPool(asked.Pool));
    const Keeper = definePlugin(() => ({
      name: unique("keeper"),
      setup: () => void useActorPool(kept.Pool),
    }));
    const entered: number[] = [];
    let held: Handle | undefined;
    const A = level([asked.Pool], (handles) => void entered.push(active(at(handles))));
    const B = level([asked.Pool, kept.Pool], (handles) => {
      held = at(handles, 1);
      fill(at(handles), 3);
      fill(held, 2);
      throw new Error("enter failed");
    });
    await play(
      [A, B],
      async ({ nav }) => {
        await expect(nav.replace(B.sceneName, {})).rejects.toThrow("enter failed");
        expect({ entered, held: held === undefined ? -1 : active(held) }).toEqual({
          entered: [0, 0],
          held: 2,
        });
      },
      [kept.Bullet._plugin, kept.Pool.plugin, Keeper()],
    );
  });

  it("survivor", async () => {
    const shots = bullets();
    const turrets = bullets({ scope: "global" }, () => void useActorPool(shots.Pool));
    let pool: Handle | undefined;
    let ids: EntityId[] = [];
    const A = level([turrets.Pool, shots.Pool], (handles) => {
      ids = fill(at(handles), 2);
      pool = at(handles, 1);
      fill(pool, 3);
    });
    const B = level([turrets.Pool]);
    const C = level([turrets.Pool, shots.Pool]);
    await play([A, B, C], async ({ handle, nav }) => {
      await nav.replace(B.sceneName, {});
      const held = pool;
      if (held === undefined) throw new Error("the first level did not enter");
      const replaced = active(held);
      // Both turrets outlive their level: one that ends leaves the shots of the other alone.
      handle.engine.run(() => fill(held, 2));
      handle.engine.destroyEntity(at(ids));
      await handle.advance(1, STEP);
      const survivor = active(held);
      // They keep nothing alive when a level that asked for the shots is left.
      await nav.replace(C.sceneName, {});
      await nav.replace(B.sceneName, {});
      expect({ replaced, survivor, left: active(held) }).toEqual({
        replaced: 0,
        survivor: 2,
        left: 0,
      });
    });
  });

  it("onDestroy acquire", async () => {
    const results: number[][] = [];
    for (const boomFirst of [false, true]) {
      let boomPool: Handle | undefined;
      const boom = bullets();
      const bullet = bullets({}, () => onDestroy(() => void boomPool?.acquire()));
      const pools = boomFirst ? [boom.Pool, bullet.Pool] : [bullet.Pool, boom.Pool];
      const own = boomFirst ? 1 : 0;
      const A = level(pools, (handles) => {
        boomPool = at(handles, 1 - own);
        fill(at(handles, own), 5);
      });
      const B = level(pools, (handles) => void results.push(handles.map(active)));
      await play([A, B], async ({ nav }) => void (await nav.replace(B.sceneName, {})));
    }
    expect(results).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});
