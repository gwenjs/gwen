/**
 * @file State of one scope, read and driven through the public scope surface only.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActorPool,
  useEntityId,
} from "@gwenjs/core/actor";
import { hotReplaceActor } from "@gwenjs/core/hmr";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";
import type { GwenScopeState, IGwenScope } from "@gwenjs/schema";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const engines: Engine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

async function openEngine(): Promise<Engine> {
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  return engine;
}

/** The scope a system factory runs in, taken with the public kit accessor. */
async function systemScope(engine: Engine, name: string): Promise<IGwenScope> {
  let taken: IGwenScope | null = null;
  await engine.use(
    defineSystem(name, () => {
      taken = getCurrentScope();
    })(),
  );
  if (taken === null) throw new Error("no scope in the system factory");
  return taken;
}

const UPDATE_NAMES = [
  "engine:tick",
  "engine:before-update",
  "engine:update",
  "engine:after-update",
  "engine:afterTick",
] as const;

/** Count every update name, the render name and the scene:leave event on one scope. */
function countAll(scope: IGwenScope): {
  update: Record<string, number>;
  render: () => number;
  leave: () => number;
} {
  const update: Record<string, number> = {};
  for (const name of UPDATE_NAMES) {
    update[name] = 0;
    scope.hook(name, () => {
      update[name] = (update[name] ?? 0) + 1;
    });
  }
  let render = 0;
  let leave = 0;
  scope.hook("engine:render", () => {
    render++;
  });
  scope.hook("scene:leave", () => {
    leave++;
  });
  return { update, render: () => render, leave: () => leave };
}

async function frames(engine: Engine, count: number): Promise<void> {
  for (let i = 0; i < count; i++) await engine.advance(1 / 60);
}

describe("scope state", () => {
  it("a system scope without a scene reads its defaults", async () => {
    const engine = await openEngine();
    const scope = await systemScope(engine, "defaults");
    expect(scope.owner).toBeNull();
    expect(scope.scene).toBeNull();
    expect(scope.realTime).toBe(false);
    expect(scope.state).toBe("active");
  });

  it("pause gives dormant and resume restores active", async () => {
    const engine = await openEngine();
    const scope = await systemScope(engine, "pausable");
    const seen = countAll(scope);

    scope.pause();
    await frames(engine, 3);
    await engine.hooks.callHook("scene:leave", "menu");
    for (const name of UPDATE_NAMES) expect(seen.update[name], name).toBe(0);
    expect(seen.render()).toBe(0);
    expect(seen.leave()).toBe(0);
    expect(scope.state).toBe("dormant");
    expect(scope.paused).toBe(true);

    scope.resume();
    await frames(engine, 3);
    await engine.hooks.callHook("scene:leave", "menu");
    for (const name of UPDATE_NAMES) expect(seen.update[name], name).toBe(3);
    expect(seen.render()).toBe(3);
    expect(seen.leave()).toBe(1);
    expect(scope.state).toBe("active");

    // The engine bus hands back the function that unsubscribes: one fire, then none.
    let engineFires = 0;
    const off = engine.hooks.hook("engine:update", () => {
      engineFires++;
    });
    await frames(engine, 1);
    expect(engineFires).toBe(1);
    off();
    off();
    await frames(engine, 1);
    expect(engineFires).toBe(1);
  });

  it("onStateChange fires once per change with state and previous", async () => {
    const engine = await openEngine();
    const scope = await systemScope(engine, "listened");
    const changes: string[] = [];
    const off = scope.onStateChange((state: GwenScopeState, previous: GwenScopeState) => {
      changes.push(`${previous}>${state}`);
    });

    scope.pause();
    scope.pause();
    expect(changes).toEqual(["active>dormant"]);
    scope.resume();
    expect(changes).toEqual(["active>dormant", "dormant>active"]);

    off();
    scope.pause();
    expect(changes).toEqual(["active>dormant", "dormant>active"]);
  });

  it("pause on one engine leaves the other engine running", async () => {
    const engineA = await openEngine();
    const engineB = await openEngine();
    const scopeA = await systemScope(engineA, "a");
    const scopeB = await systemScope(engineB, "b");
    const seenB = countAll(scopeB);
    let heardB = 0;
    scopeB.onStateChange(() => {
      heardB++;
    });

    scopeA.pause();
    await frames(engineA, 3);
    await frames(engineB, 3);

    expect(scopeA.state).toBe("dormant");
    expect(scopeB.state).toBe("active");
    expect(heardB).toBe(0);
    expect(seenB.update["engine:update"]).toBe(3);
  });

  it("a disposed scope ignores pause, resume and onStateChange", async () => {
    const engine = await openEngine();
    const scope = await systemScope(engine, "disposed");
    let heard = 0;
    const listener = (): void => {
      heard++;
    };
    scope.onStateChange(listener);
    scope.dispose();

    expect(() => scope.pause()).not.toThrow();
    expect(() => scope.resume()).not.toThrow();
    let off: () => void = () => {};
    expect(() => {
      off = scope.onStateChange(listener);
    }).not.toThrow();
    expect(() => scope.pause()).not.toThrow();
    expect(() => off()).not.toThrow();
    expect(heard).toBe(0);
  });

  it("a listener that resumes inside a change leaves every last event equal to the state", async () => {
    const engine = await openEngine();
    const scope = await systemScope(engine, "reentrant");
    const first: string[] = [];
    const second: string[] = [];
    scope.onStateChange((state, previous) => {
      first.push(`${previous}>${state}`);
      if (state === "dormant") scope.resume();
    });
    scope.onStateChange((state, previous) => {
      second.push(`${previous}>${state}`);
    });

    scope.pause();

    expect(scope.state).toBe("active");
    expect(first.at(-1)).toBe("dormant>active");
    expect(second.at(-1)).toBe("dormant>active");
  });

  it.runIf(__GWEN_DEV__)(
    "a dormant pooled actor swapped in place reports dormant>active once when acquired",
    async () => {
      const engine = await openEngine();
      const scopes = new Map<bigint, IGwenScope>();
      const unit = () =>
        defineActor("StateUnit", definePrefab([]), () => {
          const scope = getCurrentScope();
          if (scope !== null) scopes.set(useEntityId(), scope);
          return {};
        });
      const Unit = unit();
      await engine.use(Unit._plugin);
      const definition = defineActorPool(Unit, { size: 2 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      const first = pool.acquire();
      pool.release(first);
      await frames(engine, 1);

      await hotReplaceActor(Unit, unit());
      const swapped = scopes.get(first);
      const changes: string[] = [];
      swapped?.onStateChange((state, previous) => {
        changes.push(`${previous}>${state}`);
      });
      expect(swapped?.state).toBe("dormant");
      expect(pool.acquire()).toBe(first);

      expect(changes).toEqual(["dormant>active"]);
      expect(swapped?.state).toBe("active");
    },
  );
});
