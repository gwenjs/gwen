import { GwenContextError } from "@gwenjs/core";
import { stubComponent, stubValue } from "../helpers/stub-component";
import { afterEach, describe, it, expect } from "vitest";
import { GwenError } from "@gwenjs/schema";
import { definePrefab, defineActor } from "../../src/actor/index";
import { createEngine } from "../../src/node";
import { readLiveQueryIds } from "../../src/engine/engine-internals";
import {
  defineSystem,
  onUpdate,
  onBeforeUpdate,
  onAfterUpdate,
  onRender,
  useQuery,
} from "../../src/system/runtime/define-system";
import { defineComponent, Types } from "../../src/schema";
import { onDestroy } from "../../src/actor/runtime/define-actor";
import { useHook } from "../../src/hooks/use-hook";
import { onDisable, onRelease, onReset, useEntityId } from "../../src/actor/runtime/define-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { PoolExhaustedError } from "../../src/actor/runtime/pool/errors";
import { createEntityId, entityGeneration, entityIndex } from "../../src/types/entity";
import { CoreErrorCodes } from "../../src/errors.generated";
import { GwenPluginDependencyError } from "../../src/core/error-classes/plugin";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { ActorPool, ActorPoolDefinition } from "../../src/actor/runtime/pool/types";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { defineScene } from "../../src/scene/index";
import { defineSceneRouter } from "../../src/router/defines/define-scene-router";
import { useSceneRouter } from "../../src/router/uses/use-scene-router";
import { activateTestWasm } from "../helpers/activate-test-wasm";

const Hp = stubValue("Hp");
const TestPrefab = definePrefab([{ def: Hp, defaults: { value: 100 } }]);

describe("ActorInstance pool fields", () => {
  it("instance has _scope, _release=[], _reset=[] after spawn", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);

    const id = Actor._plugin.spawn!();
    const inst = Actor._instances.get(id)!;

    expect(inst._scope).toBeDefined();
    expect(inst._release).toEqual([]);
    expect(inst._reset).toEqual([]);
  });
});

describe("dormant frame skip", () => {
  it("onUpdate is NOT called for dormant instances", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onUpdate(spy);
    });
    await engine.use(Actor._plugin);

    const id = Actor._plugin.spawn!();
    Actor._instances.get(id)!._scope.pause();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).not.toHaveBeenCalled();
  });

  it("onBeforeUpdate is NOT called for dormant instances", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onBeforeUpdate(spy);
    });
    await engine.use(Actor._plugin);

    Actor._instances.get(Actor._plugin.spawn!())!._scope.pause();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).not.toHaveBeenCalled();
  });

  it("onAfterUpdate is NOT called for dormant instances", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onAfterUpdate(spy);
    });
    await engine.use(Actor._plugin);

    Actor._instances.get(Actor._plugin.spawn!())!._scope.pause();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).not.toHaveBeenCalled();
  });

  it("onRender is NOT called for dormant instances", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onRender(spy);
    });
    await engine.use(Actor._plugin);

    Actor._instances.get(Actor._plugin.spawn!())!._scope.pause();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).not.toHaveBeenCalled();
  });

  it("callbacks resume when scope is resumed", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onUpdate(spy);
    });
    await engine.use(Actor._plugin);

    const inst = Actor._instances.get(Actor._plugin.spawn!())!;
    inst._scope.pause();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    expect(spy).not.toHaveBeenCalled();

    inst._scope.resume();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).toHaveBeenCalledOnce();
  });

  it("non-dormant instances still receive callbacks", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onUpdate(spy);
    });
    await engine.use(Actor._plugin);
    Actor._plugin.spawn!();

    activateTestWasm(engine);
    await engine.start();
    await engine.advance(0.016);
    await engine.stop();

    expect(spy).toHaveBeenCalled();
  });
});

describe("useHook dormant guard via ScopedHookable", () => {
  it("event handler is NOT called when scope is paused", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      useHook("engine:tick", spy);
    });
    await engine.use(Actor._plugin);

    Actor._instances.get(Actor._plugin.spawn!())!._scope.pause();
    engine.hooks.callHook("engine:tick", 16);

    expect(spy).not.toHaveBeenCalled();
  });

  it("event handler IS called when scope is active", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      useHook("engine:tick", spy);
    });
    await engine.use(Actor._plugin);
    Actor._plugin.spawn!();

    engine.hooks.callHook("engine:tick", 16);

    expect(spy).toHaveBeenCalledOnce();
  });

  it("event cleanup works after pause/resume cycle", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      useHook("engine:tick", spy);
    });
    await engine.use(Actor._plugin);

    const id = Actor._plugin.spawn!();
    const inst = Actor._instances.get(id)!;

    // Pause → event is silenced
    inst._scope.pause();
    engine.hooks.callHook("engine:tick", 16);
    expect(spy).not.toHaveBeenCalled();

    // Resume → event fires again
    inst._scope.resume();
    engine.hooks.callHook("engine:tick", 16);
    expect(spy).toHaveBeenCalledOnce();

    // Despawn → scope.dispose() removes the handler
    Actor._plugin.despawn!(id);
    engine.hooks.callHook("engine:tick", 16);
    expect(spy).toHaveBeenCalledOnce(); // still once
  });
});

describe("onRelease composable", () => {
  it("registers a callback on instance._release", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onRelease(spy);
    });
    await engine.use(Actor._plugin);

    const inst = Actor._instances.get(Actor._plugin.spawn!())!;

    expect(inst._release).toHaveLength(1);
    inst._release[0]!();
    expect(spy).toHaveBeenCalledOnce();
  });

  it("multiple onRelease calls register multiple callbacks", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {
      onRelease(vi.fn());
      onRelease(vi.fn());
      onRelease(vi.fn());
    });
    await engine.use(Actor._plugin);

    const inst = Actor._instances.get(Actor._plugin.spawn!())!;
    expect(inst._release).toHaveLength(3);
  });

  it("throws when called outside a defineActor factory", () => {
    let thrown: unknown;
    try {
      onRelease(() => {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GwenContextError);
    if (!(thrown instanceof GwenContextError)) return;
    expect(thrown.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
    expect(thrown.composable).toBe("onRelease");
  });
});

describe("onReset composable", () => {
  it("registers a callback on instance._reset", async () => {
    const engine = await createEngine();
    const spy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onReset(spy);
    });
    await engine.use(Actor._plugin);

    const inst = Actor._instances.get(Actor._plugin.spawn!())!;
    expect(inst._reset).toHaveLength(1);

    inst._reset[0]!({ value: 42 });
    expect(spy).toHaveBeenCalledWith({ value: 42 });
  });

  it("throws when called outside a defineActor factory", () => {
    let thrown: unknown;
    try {
      onReset(() => {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GwenContextError);
    if (!(thrown instanceof GwenContextError)) return;
    expect(thrown.code).toBe("CORE:OUTSIDE_ACTOR_CONTEXT");
    expect(thrown.composable).toBe("onReset");
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function makePool(size: number, opts?: Partial<Parameters<typeof defineActorPool>[1]>) {
  const engine = await createEngine();
  const Actor = defineActor(TestPrefab, () => {});
  await engine.use(Actor._plugin);
  const definition = defineActorPool(Actor, { size, ...opts });
  await engine.use(definition.plugin);
  const pool = handleOf(engine, definition);
  return { engine, Actor, definition, pool };
}

/** The public handle of a definition, obtained the way game code gets it. */
function handleOf<Props, PublicAPI>(
  engine: Awaited<ReturnType<typeof createEngine>>,
  definition: ActorPoolDefinition<Props, PublicAPI>,
): ActorPool<Props, PublicAPI> {
  return engine.run(() => useActorPool(definition));
}

async function flush(engine: Awaited<ReturnType<typeof createEngine>>) {
  await engine.advance(0.016);
}

// ─── acquire ─────────────────────────────────────────────────────────────────

describe("defineActorPool — acquire", () => {
  it("returns an EntityId", async () => {
    const { pool } = await makePool(5);
    expect(typeof pool.acquire()).toBe("bigint");
  });

  it("increments stats.active", async () => {
    const { pool } = await makePool(5);
    pool.acquire();
    pool.acquire();
    expect(pool.stats().active).toBe(2);
    expect(pool.stats().available).toBe(0);
  });

  it("lazy-allocates a new entity when pool is empty", async () => {
    const { Actor, pool } = await makePool(5);
    expect(Actor._instances.size).toBe(0);
    pool.acquire();
    expect(Actor._instances.size).toBe(1);
  });

  it("reuses a dormant slot (same EntityId)", async () => {
    const { engine, pool } = await makePool(5);
    const id1 = pool.acquire();
    pool.release(id1);
    await flush(engine);

    const id2 = pool.acquire();
    expect(id2).toBe(id1);
  });

  it("does NOT call onReset on first acquire", async () => {
    const engine = await createEngine();
    const resetSpy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onReset(resetSpy);
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    pool.acquire();
    expect(resetSpy).not.toHaveBeenCalled();
  });

  it("calls onReset with props on reuse", async () => {
    const engine = await createEngine();
    const resetSpy = vi.fn();
    const Actor = defineActor(TestPrefab, (_props: { value: number }) => {
      onReset(resetSpy);
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    const id = pool.acquire({ value: 0 });
    pool.release(id);
    await flush(engine);

    pool.acquire({ value: 77 });
    expect(resetSpy).toHaveBeenCalledWith({ value: 77 });
  });

  it("writes prefab defaults back into the same component object on slot reuse", async () => {
    const { engine, pool } = await makePool(5);
    try {
      const id = pool.acquire();
      const hp = engine.getComponent(id, Hp);
      expect(hp).toEqual({ value: 100 });
      if (!hp) return;
      engine.addComponent(id, Hp, { value: 3 });
      pool.release(id);
      await flush(engine);
      // Dormant: the previous life's value stays until the slot is reused.
      expect(engine.getComponent(id, Hp)).toEqual({ value: 3 });
      const cached = readLiveQueryIds(engine, [Hp]);

      expect(pool.acquire()).toBe(id);
      expect(engine.getComponent(id, Hp)).toEqual({ value: 100 });
      // In place: the cached query id list is not invalidated.
      expect(readLiveQueryIds(engine, [Hp])).toBe(cached);
    } finally {
      await engine.stop();
    }
  });

  it("reused equals fresh: a field set only by the component defaults is reset on reuse", async () => {
    const Pair = defineComponent({
      name: "PoolPairDefaults56",
      schema: { a: Types.i32, b: Types.i32 },
      defaults: { a: 1, b: 2 },
    });
    const engine = await createEngine();
    try {
      const Actor = defineActor(definePrefab([{ def: Pair, defaults: { a: 7 } }]), () => {});
      await engine.use(Actor._plugin);
      const definition = defineActorPool(Actor, { size: 2 });
      await engine.use(definition.plugin);
      const pool = handleOf(engine, definition);

      const id = pool.acquire();
      const pair = engine.getComponent(id, Pair);
      if (!pair) throw new Error("the pooled actor has no Pair component");
      engine.addComponent(id, Pair, { b: 99 });
      pool.release(id);
      await flush(engine);

      expect(pool.acquire()).toBe(id);
      const fresh = pool.acquire();
      expect(fresh).not.toBe(id);
      expect(engine.getComponent(fresh, Pair)).toEqual({ a: 7, b: 2 });
      expect(engine.getComponent(id, Pair)).toEqual(engine.getComponent(fresh, Pair));
    } finally {
      await engine.stop();
    }
  });

  it("does not re-add a prefab component removed during the previous life", async () => {
    const { engine, pool } = await makePool(5);
    try {
      const id = pool.acquire();
      expect(engine.removeComponent(id, Hp)).toBe(true);
      pool.release(id);
      await flush(engine);

      expect(pool.acquire()).toBe(id);
      expect(engine.hasComponent(id, Hp)).toBe(false);
    } finally {
      await engine.stop();
    }
  });

  it("throws PoolExhaustedError when all slots are active", async () => {
    const { pool } = await makePool(2);
    pool.acquire();
    pool.acquire();
    expect(() => pool.acquire()).toThrow(PoolExhaustedError);
  });

  it("throws a clear error when called before engine.use(pool._plugin)", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    const pool = handleOf(engine, definition);
    // NOT calling engine.use(definition.plugin)

    expect(() => pool.acquire()).toThrow(/CORE:ACTOR_PLUGIN_NOT_READY/);
  });
});

// ─── release ─────────────────────────────────────────────────────────────────

describe("defineActorPool — release", () => {
  it("marks slot as available after frame flush", async () => {
    const { engine, pool } = await makePool(5);
    const id = pool.acquire();
    pool.release(id);

    // Not yet released (deferred)
    expect(pool.stats().active).toBe(1);

    await flush(engine);

    expect(pool.stats().active).toBe(0);
    expect(pool.stats().available).toBe(1);
  });

  it("calls onRelease callbacks after frame flush", async () => {
    const engine = await createEngine();
    const releaseSpy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onRelease(releaseSpy);
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    const id = pool.acquire();
    pool.release(id);
    expect(releaseSpy).not.toHaveBeenCalled(); // deferred

    await flush(engine);
    expect(releaseSpy).toHaveBeenCalledOnce();
  });

  it("is a no-op for unknown ids", async () => {
    const { pool } = await makePool(5);
    expect(() =>
      pool.release(9999n as unknown as Parameters<typeof pool.release>[0]),
    ).not.toThrow();
  });

  it("is a no-op when the same id is released twice", async () => {
    const { engine, pool } = await makePool(5);
    const id = pool.acquire();
    pool.release(id);
    pool.release(id); // second call — should not double-count
    await flush(engine);

    expect(pool.stats().available).toBe(1);
  });
});

// ─── destroyAll ──────────────────────────────────────────────────────────────

describe("defineActorPool — destroyAll", () => {
  it("clears all active slots", async () => {
    const { pool } = await makePool(5);
    pool.acquire();
    pool.acquire();
    pool.destroyAll();

    expect(pool.stats().active).toBe(0);
    expect(pool.stats().available).toBe(0);
  });

  it("clears dormant slots too", async () => {
    const { engine, pool } = await makePool(5);
    const id = pool.acquire();
    pool.release(id);
    await flush(engine);

    expect(pool.stats().available).toBe(1);
    pool.destroyAll();
    expect(pool.stats().available).toBe(0);
  });

  it("calls onDestroy on every slot, not onRelease", async () => {
    const engine = await createEngine();
    const destroySpy = vi.fn();
    const releaseSpy = vi.fn();
    const Actor = defineActor(TestPrefab, () => {
      onDestroy(destroySpy);
      onRelease(releaseSpy);
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    pool.acquire();
    pool.acquire();
    pool.destroyAll();

    expect(destroySpy).toHaveBeenCalledTimes(2);
    expect(releaseSpy).not.toHaveBeenCalled();
  });

  it("is a no-op on an empty pool", async () => {
    const { pool } = await makePool(5);
    expect(() => pool.destroyAll()).not.toThrow();
    expect(pool.stats().active).toBe(0);
  });

  it("allows acquire() after destroyAll() — creates fresh entities", async () => {
    const { pool } = await makePool(5);
    pool.acquire();
    pool.destroyAll();

    const id = pool.acquire();
    expect(typeof id).toBe("bigint");
    expect(pool.stats().active).toBe(1);
  });
});

// ─── stats ───────────────────────────────────────────────────────────────────

describe("defineActorPool — stats", () => {
  it("tracks acquireCount across the pool lifetime", async () => {
    const { engine, pool } = await makePool(10);
    const id1 = pool.acquire();
    const id2 = pool.acquire();
    pool.release(id1);
    await flush(engine);
    pool.acquire(); // reuse
    pool.release(id2);
    await flush(engine);

    expect(pool.stats().acquireCount).toBe(3);
  });

  it("tracks peakActive correctly", async () => {
    const { engine, pool } = await makePool(10);
    pool.acquire();
    const id2 = pool.acquire();
    const id3 = pool.acquire();
    pool.release(id3);
    await flush(engine);
    pool.release(id2);
    await flush(engine);

    expect(pool.stats().peakActive).toBe(3);
    expect(pool.stats().active).toBe(1);
  });

  it("peakActive does not decrease after releases", async () => {
    const { engine, pool } = await makePool(10);
    const ids = [pool.acquire(), pool.acquire(), pool.acquire()];
    for (const id of ids) {
      pool.release(id);
    }
    await flush(engine);

    expect(pool.stats().peakActive).toBe(3);
  });

  it("stats returns zeros after destroyAll except peakActive", async () => {
    const { pool } = await makePool(5);
    pool.acquire();
    pool.acquire();
    pool.destroyAll();

    const s = pool.stats();
    expect(s.active).toBe(0);
    expect(s.available).toBe(0);
    expect(s.peakActive).toBe(2); // preserved
  });
});

// ─── hooks ───────────────────────────────────────────────────────────────────

describe("defineActorPool — hooks", () => {
  it("pool:acquire fires on acquire()", async () => {
    const { pool } = await makePool(5);
    const spy = vi.fn();
    pool.hooks.hook("pool:acquire", spy);

    const id = pool.acquire();
    expect(spy).toHaveBeenCalledWith({ id, props: undefined });
  });

  it("pool:release fires after frame flush", async () => {
    const { engine, pool } = await makePool(5);
    const spy = vi.fn();
    pool.hooks.hook("pool:release", spy);

    const id = pool.acquire();
    pool.release(id);
    expect(spy).not.toHaveBeenCalled();

    await flush(engine);
    expect(spy).toHaveBeenCalledWith({ id });
  });

  it("pool:exhausted fires before throw", async () => {
    const { pool } = await makePool(1);
    const spy = vi.fn();
    pool.hooks.hook("pool:exhausted", spy);

    pool.acquire();
    expect(() => pool.acquire()).toThrow(PoolExhaustedError);
    expect(spy).toHaveBeenCalledWith({ size: 1 });
  });

  it("pool:warn fires when warnThreshold is crossed", async () => {
    const { pool } = await makePool(10, { warnThreshold: 0.5 });
    const spy = vi.fn();
    pool.hooks.hook("pool:warn", spy);

    pool.acquire();
    pool.acquire();
    pool.acquire();
    pool.acquire();
    expect(spy).not.toHaveBeenCalled();

    pool.acquire(); // 50% — crosses threshold
    expect(spy).toHaveBeenCalledOnce();
  });

  it("pool:critical fires when criticalThreshold is crossed", async () => {
    const { pool } = await makePool(10, { criticalThreshold: 0.9 });
    const spyWarn = vi.fn();
    const spyCrit = vi.fn();
    pool.hooks.hook("pool:warn", spyWarn);
    pool.hooks.hook("pool:critical", spyCrit);

    for (let i = 0; i < 9; i++) pool.acquire();
    expect(spyCrit).toHaveBeenCalledOnce();
    // warn fires at warnThreshold (0.8) but NOT at criticalThreshold (0.9) — only spyCrit should fire at 0.9
    for (const [payload] of spyWarn.mock.calls) {
      expect((payload as { ratio: number }).ratio).toBeLessThan(0.9);
    }
  });
});

// ─── scope ───────────────────────────────────────────────────────────────────

describe("defineActorPool — scope", () => {
  it("scope: 'global' calls destroyAll on engine:stop", async () => {
    const { engine, pool } = await makePool(5, { scope: "global" });
    pool.acquire();
    pool.acquire();

    await engine.start();
    await engine.stop();

    expect(pool.stats().active).toBe(0);
    expect(pool.stats().available).toBe(0);
  });

  it("scope: CustomScope calls onMount on plugin setup", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);

    const mountSpy = vi.fn();
    const definition = defineActorPool(Actor, {
      size: 5,
      scope: { onMount: mountSpy, onUnmount: vi.fn() },
    });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    expect(mountSpy).toHaveBeenCalledOnce();
    expect(mountSpy.mock.calls[0]?.[0]).toBe(pool);
  });

  it("scope: CustomScope calls onUnmount on engine:stop", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);

    const unmountSpy = vi.fn();
    const definition = defineActorPool(Actor, {
      size: 5,
      scope: { onMount: vi.fn(), onUnmount: unmountSpy },
    });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    activateTestWasm(engine);
    await engine.start();
    await engine.stop();

    expect(unmountSpy).toHaveBeenCalledOnce();
    expect(unmountSpy.mock.calls[0]?.[0]).toBe(pool);
  });
});

describe("useActorPool — scene integration", () => {
  it("returns the pool for dependency injection into systems and actors", async () => {
    // useActorPool() must return the pool so the scene factory can capture it
    // and pass it to systems/actors as a dependency — consumers must never
    // import and use the defineActorPool value directly.
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);

    let handle: ActorPool<void, void> | undefined;
    engine.run(() => {
      defineScene("test-di-return", () => {
        handle = useActorPool(definition);
      })({ register: () => {} });
    });

    expect(handle).toBe(handleOf(engine, definition));
  });

  it("calls destroyAll() automatically on scene exit", async () => {
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 5 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);
    pool.acquire();
    pool.acquire();
    expect(pool.stats().active).toBe(2);

    const SceneA = defineScene("a", () => {
      useActorPool(definition);
    });
    const SceneB = defineScene("b", () => {});

    const Router = defineSceneRouter({
      initial: "a",
      routes: {
        a: { scene: SceneA, on: { GO: "b" } },
        b: { scene: SceneB, on: {} },
      },
    });

    await engine.run(async () => {
      const nav = useSceneRouter(Router);
      await nav.send("GO");
    });

    expect(pool.stats().active).toBe(0);
    expect(pool.stats().available).toBe(0);
  });

  it("throws CORE:OUTSIDE_ENGINE_CONTEXT outside an engine context", () => {
    const definition = defineActorPool(
      defineActor(TestPrefab, () => {}),
      { size: 5 },
    );
    expect(() => useActorPool(definition)).toThrow(
      /^\[useActorPool\(\)\] Called outside defineSystem\(\) or defineActor\(\) or defineScene\(\) or plugin setup\(\) or engine\.run\(\)\.[\s\S]*\(CORE:OUTSIDE_ENGINE_CONTEXT\)$/,
    );
  });

  it("populates ctx.systems with actor and pool plugins — no manual engine.use() required", async () => {
    // Regression test: useActorPool() must register both the actor plugin and
    // the pool plugin in ctx.systems so that the Vite-generated bootstrap can
    // install them via engine.use() without any manual calls from the user.
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    const definition = defineActorPool(Actor, { size: 5 });

    const Scene = defineScene("test", () => {
      useActorPool(definition);
    });

    // Simulate the Vite-generated bootstrap: resolve the scene definition
    // and install every plugin in scene.systems into the engine.
    const sceneDef = engine.run(() => Scene({ register: () => {} }));
    for (const sys of sceneDef.systems) {
      await engine.use(sys);
    }

    // pool.acquire() must succeed — both plugins are now installed.
    const pool = handleOf(engine, definition);
    const id = pool.acquire();
    expect(typeof id).toBe("bigint");
    expect(pool.stats().active).toBe(1);
  });

  it("actor plugin is registered before the pool plugin in ctx.systems", async () => {
    // The actor plugin must appear before the pool plugin in ctx.systems so
    // that engine.use() installs them in the correct dependency order.
    const engine = await createEngine();
    const Actor = defineActor(TestPrefab, () => {});
    const definition = defineActorPool(Actor, { size: 5 });

    const Scene = defineScene("test", () => {
      useActorPool(definition);
    });

    const sceneDef = engine.run(() => Scene({ register: () => {} }));
    const actorIdx = sceneDef.systems.indexOf(Actor._plugin);
    const poolIdx = sceneDef.systems.indexOf(definition.plugin);

    expect(actorIdx).toBeGreaterThanOrEqual(0);
    expect(poolIdx).toBeGreaterThanOrEqual(0);
    expect(actorIdx).toBeLessThan(poolIdx);
  });
});

describe("DeferredReleaseQueue — double-release guard", () => {
  it("calling release() twice in the same frame does not double-despawn", async () => {
    const engine = await createEngine();
    const Position = stubComponent("Position");
    const prefab = definePrefab([{ def: Position, defaults: { x: 0 } }]);
    const Actor = defineActor(prefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 2 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    const id = pool.acquire();
    pool.release(id);
    pool.release(id); // second call — must be a no-op

    // Should not throw — only one actual _doRelease runs.
    await expect(engine.advance(0.016)).resolves.not.toThrow();
    expect(pool.stats().available).toBe(1); // one slot freed, not two
  });
});

// ─── teardown ────────────────────────────────────────────────────────────────

describe("defineActorPool — teardown", () => {
  it("acquire() throws after engine.unuse(definition.plugin.name)", async () => {
    const { engine, definition, pool } = await makePool(5);
    pool.acquire(); // ensure at least one slot is active

    await engine.unuse(definition.plugin.name);

    expect(() => pool.acquire()).toThrow(/CORE:ACTOR_PLUGIN_NOT_READY/);
  });

  it("resets stats to zero after teardown", async () => {
    const { engine, definition, pool } = await makePool(5);
    pool.acquire();
    pool.acquire();

    await engine.unuse(definition.plugin.name);

    const s = pool.stats();
    expect(s.active).toBe(0);
    expect(s.available).toBe(0);
    expect(s.acquireCount).toBe(0);
    expect(s.peakActive).toBe(0);
  });

  it("pool can be re-registered on the same engine after teardown", async () => {
    const { engine, definition, pool } = await makePool(5);
    pool.acquire();

    await engine.unuse(definition.plugin.name);

    // Re-register — must succeed and produce a working pool
    await engine.use(definition.plugin);
    const id = pool.acquire();
    expect(typeof id).toBe("bigint");
    expect(pool.stats().active).toBe(1);
  });
});

describe("DeferredReleaseQueue — integration test", () => {
  it("deferred releases process in FIFO order and queue clears before loop", async () => {
    const { pool, engine } = await makePool(5);

    // Acquire and release multiple actors
    const id1 = pool.acquire();
    const id2 = pool.acquire();
    const id3 = pool.acquire();

    // Mark all for release
    pool.release(id1);
    pool.release(id2);
    pool.release(id3);

    // Verify they're all marked pending (this is checked internally by the pool)
    const beforeStop = pool.stats();
    expect(beforeStop.active).toBe(3);

    // When engine advances a frame (or stops), the deferred releases are flushed.
    // The queue is cleared atomically before releaseFn is called.
    await engine.advance(0.016);

    // All three should be released and back in the available pool
    const afterRelease = pool.stats();
    expect(afterRelease.active).toBe(0);
    expect(afterRelease.available).toBe(3);

    await engine.stop();
  });

  it("pool releases are deferred until end of frame", async () => {
    const { pool, engine } = await makePool(10);

    // Simulate rapid acquire/release within a single frame
    const id1 = pool.acquire();
    const id2 = pool.acquire();
    const id3 = pool.acquire();

    // Before releasing, all are active
    expect(pool.stats().active).toBe(3);

    // Mark for release (deferred to end of frame)
    pool.release(id1);
    pool.release(id2);
    pool.release(id3);

    // Mid-frame, they're still "active" because release is deferred
    // They have been marked for release but the deferred queue hasn't flushed yet
    const statsBeforeFrame = pool.stats();
    expect(statsBeforeFrame.active).toBeGreaterThan(0);

    // Re-acquire from the available pool (before the deferred release flush)
    const reacquired1 = pool.acquire();
    expect(typeof reacquired1).toBe("bigint");

    // After advancing a frame (which flushes the deferred queue), releases complete
    await engine.advance(0.016);

    const statsAfterFrame = pool.stats();
    // The original 3 were released and moved back to available,
    // then 1 was re-acquired, leaving 2 available
    expect(statsAfterFrame.available).toBeGreaterThanOrEqual(2);

    await engine.stop();
  });
});

describe("defineActorPool — dormancy (#56)", () => {
  const Mark = defineComponent({
    name: "PoolMark56",
    schema: { value: Types.u32 },
  });

  async function markedPool(size: number) {
    const engine = await createEngine();
    const prefab = definePrefab([{ def: Mark, defaults: { value: 7 } }]);
    const Actor = defineActor(prefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);
    const seen: bigint[] = [];
    await engine.use(
      defineSystem("pool-mark-56", () => {
        const query = useQuery([Mark]);
        onUpdate(() => {
          seen.length = 0;
          for (const entity of query.each()) seen.push(entity.id);
        });
      })(),
    );
    return { engine, pool, seen };
  }

  it("calls the next acquire listener after clearHook and the old unsubscribe", async () => {
    const { engine, pool } = await makePool(2);
    try {
      const seen: string[] = [];
      const off = pool.hooks.hook("pool:acquire", () => {
        seen.push("A");
      });
      pool.hooks.clearHook("pool:acquire");
      off();
      pool.hooks.hook("pool:acquire", () => {
        seen.push("B");
      });
      pool.acquire();
      expect(seen).toEqual(["B"]);
    } finally {
      await engine.stop();
    }
  });

  it("calls the next acquire listener after removeAllHooks and the old unsubscribe", async () => {
    const { engine, pool } = await makePool(2);
    try {
      const seen: string[] = [];
      const off = pool.hooks.hook("pool:acquire", () => {
        seen.push("A");
      });
      pool.hooks.removeAllHooks();
      off();
      pool.hooks.hook("pool:acquire", () => {
        seen.push("B");
      });
      pool.acquire();
      expect(seen).toEqual(["B"]);
    } finally {
      await engine.stop();
    }
  });

  it("keeps calling a listener registered twice after one unsubscribe", async () => {
    const { engine, pool } = await makePool(2);
    try {
      let calls = 0;
      const listener = () => {
        calls += 1;
      };
      const off = pool.hooks.hook("pool:acquire", listener);
      pool.hooks.hook("pool:acquire", listener);
      off();
      off();
      pool.acquire();
      expect(calls).toBe(1);
    } finally {
      await engine.stop();
    }
  });

  it("keeps calling a listener registered twice after one removeHook", async () => {
    const { engine, pool } = await makePool(2);
    try {
      let calls = 0;
      const listener = () => {
        calls += 1;
      };
      pool.hooks.hook("pool:acquire", listener);
      pool.hooks.hook("pool:acquire", listener);
      pool.hooks.removeHook("pool:acquire", listener);
      pool.acquire();
      expect(calls).toBe(1);
      pool.hooks.removeHook("pool:acquire", listener);
      pool.acquire();
      expect(calls).toBe(1);
    } finally {
      await engine.stop();
    }
  });

  it("keeps calling a listener registered twice after one removeHooks", async () => {
    const { engine, pool } = await makePool(2);
    try {
      let calls = 0;
      const listener = () => {
        calls += 1;
      };
      pool.hooks.hook("pool:acquire", listener);
      pool.hooks.hook("pool:acquire", listener);
      pool.hooks.removeHooks({ "pool:acquire": listener });
      pool.acquire();
      expect(calls).toBe(1);
    } finally {
      await engine.stop();
    }
  });

  it("does not add or remove a component on acquire or release", async () => {
    const { engine, pool } = await markedPool(4);
    try {
      const id = pool.acquire();
      const mark = engine.getComponent(id, Mark);
      expect(mark).toEqual({ value: 7 });
      // Any add or remove on any entity replaces the cached id list.
      const cached = readLiveQueryIds(engine, [Mark]);
      const setOf = () => [engine.hasComponent(id, Mark), engine.hasComponent(id, Hp)];
      const before = setOf();
      expect(before).toEqual([true, false]);

      pool.release(id);
      await flush(engine);
      expect(setOf()).toEqual(before);
      expect(engine.getComponent(id, Mark)).toEqual(mark);
      expect(readLiveQueryIds(engine, [Mark])).toBe(cached);

      expect(pool.acquire()).toBe(id);
      expect(setOf()).toEqual(before);
      expect(engine.getComponent(id, Mark)).toEqual(mark);
      expect(readLiveQueryIds(engine, [Mark])).toBe(cached);
    } finally {
      await engine.stop();
    }
  });

  it("keeps the component set and isAlive across release and acquire", async () => {
    const { engine, pool } = await markedPool(4);
    const id = pool.acquire();
    const before = engine.getComponent(id, Mark);
    expect(engine.hasComponent(id, Mark)).toBe(true);
    expect(before).toEqual({ value: 7 });

    pool.release(id);
    await flush(engine);

    expect(engine.isAlive(id)).toBe(true);
    expect(engine.hasComponent(id, Mark)).toBe(true);
    expect(engine.getComponent(id, Mark)).toEqual(before);

    expect(pool.acquire()).toBe(id);
    expect(engine.hasComponent(id, Mark)).toBe(true);
    expect(engine.getComponent(id, Mark)).toEqual({ value: 7 });
  });

  it("useQuery skips a released entity after the flush and includes it after acquire", async () => {
    const { engine, pool, seen } = await markedPool(4);
    const id = pool.acquire();
    await flush(engine);
    expect(seen).toContain(id);

    pool.release(id);
    await flush(engine);
    expect(engine.isAlive(id)).toBe(true);
    const afterFlush: bigint[] = [];
    for (const entity of engine.createLiveQuery([Mark])) afterFlush.push(entity.id);
    expect(afterFlush).not.toContain(id);
    // onUpdate runs before engine:afterTick, so the system sees the skip next frame.
    await flush(engine);
    expect(seen).not.toContain(id);

    expect(pool.acquire()).toBe(id);
    await flush(engine);
    expect(seen).toContain(id);
  });

  it("a release inside onRelease is processed at the next flush", async () => {
    const engine = await createEngine();
    const prefab = definePrefab([{ def: Mark, defaults: { value: 1 } }]);
    let releaseHeld: () => void = () => {};
    let nested = false;
    const Actor = defineActor(prefab, () => {
      onRelease(() => {
        if (nested) return;
        nested = true;
        releaseHeld();
      });
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 4 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    const first = pool.acquire();
    releaseHeld = () => pool.release(first);
    const second = pool.acquire();
    pool.release(second);
    await flush(engine);

    expect(pool.stats().available).toBe(1);
    expect(pool.stats().active).toBe(1);

    await flush(engine);
    expect(pool.stats().available).toBe(2);
    expect(pool.stats().active).toBe(0);
  });

  it("keeps pool hook payloads", async () => {
    const engine = await createEngine();
    const prefab = definePrefab([{ def: Mark, defaults: { value: 1 } }]);
    const Actor = defineActor(prefab, (_props: { value: number }) => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 2 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);
    const acquired: { id: bigint; props: unknown }[] = [];
    const released: { id: bigint }[] = [];
    pool.hooks.hook("pool:acquire", (payload) => {
      acquired.push(payload);
    });
    pool.hooks.hook("pool:release", (payload) => {
      released.push(payload);
    });

    const id = pool.acquire({ value: 3 });
    expect(acquired).toEqual([{ id, props: { value: 3 } }]);
    pool.release(id);
    await flush(engine);
    expect(released).toEqual([{ id }]);
  });

  it("never re-acquires a slot destroyed by the engine", async () => {
    const { engine, pool } = await markedPool(2);
    const id = pool.acquire();
    expect(engine.destroyEntity(id)).toBe(true);
    pool.release(id);
    await flush(engine);
    const next = pool.acquire();
    expect(next).not.toBe(id);
    expect(engine.isAlive(next)).toBe(true);
  });

  it("tracks the new entity id when a released index is destroyed and acquired again", async () => {
    const engine = await createEngine();
    const prefab = definePrefab([{ def: Mark, defaults: { value: 7 } }]);
    const disabled: bigint[] = [];
    const released: bigint[] = [];
    const Actor = defineActor(prefab, () => {
      const id = useEntityId();
      onDisable(() => {
        disabled.push(id);
      });
      onRelease(() => {
        released.push(id);
      });
    });
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size: 2 });
    await engine.use(definition.plugin);
    const pool = handleOf(engine, definition);

    const oldId = pool.acquire();
    pool.release(oldId);
    expect(engine.destroyEntity(oldId)).toBe(true);

    const next = pool.acquire();
    expect(next).not.toBe(oldId);
    expect(entityIndex(next)).toBe(entityIndex(oldId));
    expect(released).toEqual([oldId]);
    expect(disabled).toEqual([oldId]);

    await flush(engine);
    expect(pool.stats().active).toBe(1);
    expect(engine.isAlive(next)).toBe(true);
    expect(engine.isAlive(oldId)).toBe(false);
    expect(released).toEqual([oldId]);
    expect(disabled).toEqual([oldId]);

    pool.release(next);
    expect(engine.destroyEntity(next)).toBe(true);
    const recycled = pool.acquire();
    expect(recycled).not.toBe(next);
    expect(entityIndex(recycled)).toBe(entityIndex(next));
    pool.release(recycled);
    await flush(engine);
    expect(pool.stats().active).toBe(0);
    expect(pool.stats().available).toBe(1);
    expect(pool.acquire()).toBe(recycled);
  });

  it("keeps the cached query id list across an in-place component write", async () => {
    const engine = await createEngine();
    const id = engine.createEntity();
    engine.addComponent(id, Mark, { value: 1 });
    const first = readLiveQueryIds(engine, [Mark]);
    engine.addComponent(id, Mark, { value: 4 });
    expect(readLiveQueryIds(engine, [Mark])).toBe(first);
    expect(engine.getComponent(id, Mark)).toEqual({ value: 4 });
    const other = engine.createEntity();
    engine.addComponent(other, Mark, { value: 2 });
    const after = readLiveQueryIds(engine, [Mark]);
    expect(after).toBe(first);
    expect(after).toContain(other);
  });

  it("does not leave a recycled slot dormant after destroyAll", async () => {
    const { engine, pool, seen } = await markedPool(2);
    const id = pool.acquire();
    pool.release(id);
    await flush(engine);
    pool.destroyAll();

    const fresh = engine.createEntity();
    engine.addComponent(fresh, Mark, { value: 1 });
    await flush(engine);
    expect(engine.isAlive(fresh)).toBe(true);
    expect(seen).toContain(fresh);
  });
});

describe("isEntityDormant", () => {
  const Tag = defineComponent({
    name: "DormancyReadTag",
    schema: { value: Types.u32 },
  });
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  /**
   * The public read. The presence assertion is the first thing a core without
   * `isEntityDormant` fails, so the base fails on an assertion and not on a TypeError.
   */
  async function dormancyRead(): Promise<(engine: GwenEngine, id: unknown) => unknown> {
    const read: unknown = Reflect.get(await import("../../src/index"), "isEntityDormant");
    expect(typeof read).toBe("function");
    if (typeof read !== "function") throw new Error("isEntityDormant is not exported");
    return (engine, id) => Reflect.apply(read, undefined, [engine, id]);
  }

  async function dormancyPool(size: number, maxEntities = 32, withRow = true) {
    const engine = await createEngine({ maxEntities });
    engines.push(engine);
    const prefab = withRow
      ? definePrefab([{ def: Tag, defaults: { value: 1 } }])
      : definePrefab([]);
    const Actor = defineActor(prefab, () => {});
    await engine.use(Actor._plugin);
    const definition = defineActorPool(Actor, { size });
    await engine.use(definition.plugin);
    return { engine, pool: handleOf(engine, definition) };
  }

  it("isEntityDormant is false for an acquired pooled actor, true once its release is flushed, and false again after the next acquire of the same id", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine, pool } = await dormancyPool(2);
    const id = pool.acquire();
    expect(isEntityDormant(engine, id)).toBe(false);

    pool.release(id);
    await flush(engine);
    expect(isEntityDormant(engine, id)).toBe(true);

    const again = pool.acquire();
    expect(again).toBe(id);
    expect(isEntityDormant(engine, again)).toBe(false);
  });

  it("isEntityDormant stays false for an actor released in the current frame and turns true when the frame ends", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine, pool } = await dormancyPool(1);
    const id = pool.acquire();
    pool.release(id);
    expect(isEntityDormant(engine, id)).toBe(false);

    await flush(engine);
    expect(isEntityDormant(engine, id)).toBe(true);
  });

  it("isEntityDormant is false for a destroyed pooled actor, a stale generation, a never allocated index, an index past the capacity and the empty reference", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine, pool } = await dormancyPool(1, 4);
    const id = pool.acquire();
    pool.release(id);
    await flush(engine);
    expect(isEntityDormant(engine, id)).toBe(true);

    const stale = createEntityId(entityIndex(id), entityGeneration(id) + 1);
    expect(isEntityDormant(engine, stale)).toBe(false);
    const unused = createEntityId(entityIndex(id) === 2 ? 3 : 2, 0);
    expect(engine.isAlive(unused)).toBe(false);
    expect(isEntityDormant(engine, unused)).toBe(false);
    expect(isEntityDormant(engine, createEntityId(4, 0))).toBe(false);
    expect(isEntityDormant(engine, createEntityId(1000000, 0))).toBe(false);
    expect(isEntityDormant(engine, createEntityId(4294967295, 4294967295))).toBe(false);

    pool.destroyAll();
    expect(engine.isAlive(id)).toBe(false);
    expect(isEntityDormant(engine, id)).toBe(false);
  });

  it("isEntityDormant answers for its own engine when two engines hold the same entity ids", async () => {
    const isEntityDormant = await dormancyRead();
    const a = await dormancyPool(1);
    const b = await dormancyPool(1);
    const idA = a.pool.acquire();
    const idB = b.pool.acquire();
    expect(idA).toBe(idB);

    a.pool.release(idA);
    await flush(a.engine);
    await flush(b.engine);
    expect(isEntityDormant(a.engine, idA)).toBe(true);
    expect(isEntityDormant(b.engine, idB)).toBe(false);
  });

  it("isEntityDormant is false for a released pooled actor that has no component row", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine, pool } = await dormancyPool(1, 32, false);
    const id = pool.acquire();
    pool.release(id);
    await flush(engine);
    expect(pool.stats().available).toBe(1);
    expect(engine.isAlive(id)).toBe(true);
    expect(isEntityDormant(engine, id)).toBe(false);
  });

  it("isEntityDormant throws CORE:INVALID_ENTITY_ID with its documented message for an id that is not a bigint", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine } = await dormancyPool(1);
    let caught: unknown;
    try {
      isEntityDormant(engine, 5);
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught).toMatchObject({ code: CoreErrorCodes.INVALID_ENTITY_ID });
    const message = caught instanceof Error ? caught.message : "";
    expect(message).toContain("[entityIndex()] EntityId must be a bigint.");
    expect(message).toContain(
      "See https://gwenjs.github.io/gwen/api/errors#core-invalid-entity-id (CORE:INVALID_ENTITY_ID)",
    );
  });

  it("isEntityDormant throws CORE:ENGINE_DISPOSED once the engine has stopped", async () => {
    const isEntityDormant = await dormancyRead();
    const { engine, pool } = await dormancyPool(1);
    const id = pool.acquire();
    pool.release(id);
    await flush(engine);
    expect(isEntityDormant(engine, id)).toBe(true);

    await engine.stop();
    let caught: unknown;
    try {
      isEntityDormant(engine, id);
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GwenError);
    expect(caught).toMatchObject({ code: CoreErrorCodes.ENGINE_DISPOSED });
  });
});

describe("defineActorPool — definition", () => {
  it("defineActorPool returns only plugin, actorName and _pool", () => {
    const Actor = defineActor(TestPrefab, () => {});
    const definition = defineActorPool(Actor, { size: 2 });

    expect(Object.keys(definition).sort()).toEqual(["_pool", "actorName", "plugin"]);
    expect("acquire" in definition).toBe(false);
  });

  it("engine.use(definition.plugin) without the actor plugin rejects with GwenPluginDependencyError", async () => {
    const engine = await createEngine();
    try {
      const Actor = defineActor(TestPrefab, () => {});
      const definition = defineActorPool(Actor, { size: 2 });

      let thrown: unknown;
      try {
        await engine.use(definition.plugin);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(GwenPluginDependencyError);
      if (!(thrown instanceof GwenPluginDependencyError)) return;
      expect(thrown.code).toBe("CORE:PLUGIN_DEPENDENCY_MISSING");
      expect(thrown.missing).toEqual([{ kind: "plugin", name: Actor._plugin.name }]);
    } finally {
      await engine.stop();
    }
  });

  it("engine.unuse(Actor.plugin.name) rejects CORE:PLUGIN_IN_USE while the pool plugin is installed", async () => {
    const engine = await createEngine();
    try {
      const Actor = defineActor(TestPrefab, () => {});
      const definition = defineActorPool(Actor, { size: 2 });
      await engine.use(Actor._plugin);
      await engine.use(definition.plugin);

      let thrown: unknown;
      try {
        await engine.unuse(Actor._plugin.name);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(GwenPluginDependencyError);
      if (!(thrown instanceof GwenPluginDependencyError)) return;
      expect(thrown.code).toBe("CORE:PLUGIN_IN_USE");
    } finally {
      await engine.stop();
    }
  });
});
