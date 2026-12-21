/**
 * @file Every actor creation in a scene factory is refused with `CORE:SCENE_SPAWN_IN_FACTORY`:
 * `spawn()`, a pool `acquire()` and a layout load. Real engines, real WASM, public API only.
 */

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { GwenActorError } from "../../src/core/error-classes/actor.js";
import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineActorPool,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useActorPool,
  useLayout,
} from "../../src/actor/index.js";
import type { ActorPool } from "../../src/actor/index.js";
import type { GwenEngine } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const CODE = "CORE:SCENE_SPAWN_IN_FACTORY";

const Prefab = definePrefab([{ def: stubValue("CreateInFactoryHp"), defaults: { value: 1 } }]);

/** The code and message of an error, or `null` when `error` is not one. */
function describeError(error: unknown): { code: string; message: string } | null {
  if (!(error instanceof GwenActorError)) return null;
  return { code: error.code, message: error.message };
}

/** What `call` did: `null` when it went through, else the code and message it was refused with. */
async function attempt(call: () => unknown): Promise<{ code: string; message: string } | null> {
  try {
    await call();
    return null;
  } catch (error) {
    return describeError(error);
  }
}

/** The code of a refused start, and whether its message names the scene and `onEnter`. */
function refusal(error: unknown, scene: string): unknown {
  const got = describeError(error);
  if (got === null) return error;
  return {
    code: got.code,
    namesScene: got.message.includes(scene),
    namesOnEnter: got.message.includes("onEnter"),
  };
}

const REFUSED = { code: CODE, namesScene: true, namesOnEnter: true };

/** The rocks a layout placed: one actor, installed on the engine. */
async function rocksOn(engine: GwenEngine): Promise<{
  Layout: ReturnType<typeof defineLayout>;
  count: () => number;
}> {
  const Rock = defineActor(definePrefab([]), () => ({}));
  await engine.use(Rock._plugin);
  const Layout = defineLayout(() => ({ a: placeActor(Rock), b: placeActor(Rock) }));
  return { Layout, count: () => engine.run(() => useActor(Rock).count()) };
}

describe("scene create in factory", () => {
  it("a pool acquire in a scene factory rejects", async () => {
    const engine = await boot();
    const Unit = defineActor("CreateInFactoryPoolUnit", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 2 });
    const made: { pool: ActorPool<void, unknown> | null } = { pool: null };
    const Level = defineScene("CreateInFactoryPoolLevel", () => {
      const pool = useActorPool(UnitPool);
      made.pool = pool;
      pool.acquire();
    });

    const error = await rejectionOf(
      startScenes(engine, manifestOf(Level), "CreateInFactoryPoolLevel"),
    );

    expect({
      refused: refusal(error, "CreateInFactoryPoolLevel"),
      active: made.pool?.stats().active,
      acquired: made.pool?.stats().acquireCount,
    }).toEqual({ refused: REFUSED, active: 0, acquired: 0 });
  });

  it("a non-lazy useLayout in a scene factory rejects", async () => {
    /** One start with a non-lazy layout; `options` adds `chunkSize` or not. */
    const start = async (name: string, options: { chunkSize?: number }): Promise<unknown> => {
      const engine = await boot();
      const { Layout, count } = await rocksOn(engine);
      let sync: unknown = null;
      const Level = defineScene(name, () => {
        try {
          useLayout(Layout, options);
        } catch (error) {
          sync = describeError(error)?.code;
          throw error;
        }
      });
      const error = await rejectionOf(startScenes(engine, manifestOf(Level), name));
      await frames(engine, 2);
      return { sync, refused: refusal(error, name), count: count() };
    };

    expect({
      whole: await start("CreateInFactoryLayoutWhole", {}),
      chunked: await start("CreateInFactoryLayoutChunked", { chunkSize: 1 }),
    }).toEqual({
      whole: { sync: CODE, refused: REFUSED, count: 0 },
      chunked: { sync: CODE, refused: REFUSED, count: 0 },
    });
  });

  it("a lazy layout load in a scene factory rejects", async () => {
    const engine = await boot();
    const { Layout, count } = await rocksOn(engine);
    const made: { loading: Promise<{ code: string; message: string } | null> | null } = {
      loading: null,
    };
    const Level = defineScene("CreateInFactoryLoadLevel", () => {
      const layout = useLayout(Layout, { lazy: true });
      made.loading = attempt(() => layout.load());
    });

    await startScenes(engine, manifestOf(Level), "CreateInFactoryLoadLevel");
    const refused = await made.loading;
    await frames(engine, 1);

    expect({
      refused:
        refused === null
          ? null
          : refusal(new GwenActorError(refused.code, refused.message), "CreateInFactoryLoadLevel"),
      count: count(),
    }).toEqual({ refused: REFUSED, count: 0 });
  });

  it("factory handles refuse in the factory and create from onEnter until a replace", async () => {
    const engine = await boot();
    const { Layout, count } = await rocksOn(engine);
    const Unit = defineActor("CreateInFactoryHandleUnit", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 2 });
    const made: { pool: ActorPool<void, unknown> | null; inFactory: string | null | undefined } = {
      pool: null,
      inFactory: undefined,
    };
    const Level = defineScene("CreateInFactoryHandleLevel", () => {
      const handle = useActorPool(UnitPool);
      const layout = useLayout(Layout, { lazy: true });
      made.pool = handle;
      try {
        handle.acquire();
      } catch (error) {
        made.inFactory = describeError(error)?.code ?? null;
      }
      onEnter(async () => {
        handle.acquire();
        await layout.load();
      });
    });
    const Other = defineScene("CreateInFactoryHandleOther", () => {});
    await startScenes(engine, manifestOf(Level, Other), "CreateInFactoryHandleLevel");
    await frames(engine, 1);
    const entered = { active: made.pool?.stats().active, count: count() };

    await navigatorOf(engine).replace("CreateInFactoryHandleOther");
    await frames(engine, 2);

    expect({
      inFactory: made.inFactory,
      entered,
      left: { active: made.pool?.stats().active, count: count() },
    }).toEqual({
      inFactory: CODE,
      entered: { active: 1, count: 2 },
      left: { active: 0, count: 0 },
    });
  });

  it("a system factory acquires, spawns and loads without refusal", async () => {
    const engine = await boot();
    const { Layout } = await rocksOn(engine);
    const Unit = defineActor("CreateInFactorySystemUnit", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 4 });
    await engine.use(Unit._plugin);
    await engine.use(UnitPool.plugin);
    type Outcome = { code: string; message: string } | null;
    const factoryPass: Promise<Outcome>[] = [];
    const updatePass: Promise<Outcome>[] = [];
    const Probe = defineSystem("CreateInFactoryProbe", () => {
      const unit = useActor(Unit);
      const pool = useActorPool(UnitPool);
      const layout = useLayout(Layout, { lazy: true });
      factoryPass.push(
        attempt(() => unit.spawn()),
        attempt(() => pool.acquire()),
        attempt(() => layout.load()),
      );
      let done = false;
      onUpdate(() => {
        if (done) return;
        done = true;
        updatePass.push(
          attempt(() => unit.spawn()),
          attempt(() => pool.acquire()),
          attempt(() => layout.dispose().then(() => layout.load())),
        );
      });
    });
    const Level = defineScene("CreateInFactorySystemLevel", () => {
      useSystem(Probe());
    });

    await startScenes(engine, manifestOf(Level), "CreateInFactorySystemLevel");
    await frames(engine, 1);

    expect({
      factory: await Promise.all(factoryPass),
      update: await Promise.all(updatePass),
    }).toEqual({ factory: [null, null, null], update: [null, null, null] });
  });

  it("spawn, acquire and layout load refuse with the same code and message", async () => {
    const engine = await boot();
    const { Layout } = await rocksOn(engine);
    const Unit = defineActor("CreateInFactorySameUnit", Prefab, () => {});
    const UnitPool = defineActorPool(Unit, { size: 2 });
    const refusals: Promise<{ code: string; message: string } | null>[] = [];
    const Level = defineScene("CreateInFactorySameLevel", () => {
      const unit = useActor(Unit);
      const pool = useActorPool(UnitPool);
      const layout = useLayout(Layout, { lazy: true });
      refusals.push(
        attempt(() => unit.spawn()),
        attempt(() => pool.acquire()),
        attempt(() => layout.load()),
      );
    });
    await startScenes(engine, manifestOf(Level), "CreateInFactorySameLevel").catch(() => {});

    const got = await Promise.all(refusals);
    const root = new URL("../../src/actor/runtime/", import.meta.url);
    const importsOnlyMark = (file: string): boolean => {
      const source = readFileSync(new URL(file, root), "utf8");
      return source.includes("scene-factory-mark") && !/from "[^"]*\/scene\//.test(source);
    };

    expect({
      codes: got.map((one) => one?.code),
      // The rendered message starts with the call in brackets: the rest is one message.
      oneMessage: new Set(got.map((one) => one?.message.replace(/^\[[^\]]*\] /, ""))).size,
      namesScene: got[0]?.message.includes("CreateInFactorySameLevel"),
      namesOnEnter: got[0]?.message.includes("onEnter"),
      poolImportsMark: importsOnlyMark("pool/define-actor-pool.ts"),
      layoutImportsMark: importsOnlyMark("use-layout.ts"),
    }).toEqual({
      codes: [CODE, CODE, CODE],
      oneMessage: 1,
      namesScene: true,
      namesOnEnter: true,
      poolImportsMark: true,
      layoutImportsMark: true,
    });
  });
});
