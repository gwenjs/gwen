/**
 * A creating handle whose scope ended refuses to create: `CORE:ACTOR_SPAWN_AFTER_SCOPE_END`, with
 * the reason (`disposed` or `asleep`) and the scope name. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";
import { GwenError } from "@gwenjs/schema";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useChildren,
  useLayout,
  usePrefab,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const CODE = "CORE:ACTOR_SPAWN_AFTER_SCOPE_END";

const Tag = defineComponent({
  name: "ScopeEndTag",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});
const tagged = definePrefab([{ def: Tag, defaults: { v: 0 } }]);
const Unit = defineActor(tagged, () => ({}));

const Level = defineLayout(() => ({ unit: placeActor(Unit) }));

function unitHandle() {
  return useActor(Unit);
}
function prefabHandle() {
  return usePrefab(tagged);
}
function lazyLevel() {
  return useLayout(Level, { lazy: true });
}
type UnitHandle = ReturnType<typeof unitHandle>;

/** What a call produced: the code, the reason and the scope name of its error, or `no throw`. */
interface Outcome {
  code: unknown;
  reason: unknown;
  scope: unknown;
}

function outcomeOf(error: unknown): Outcome {
  if (!(error instanceof GwenError))
    return { code: String(error), reason: undefined, scope: undefined };
  return {
    code: error.code,
    reason: "reason" in error ? error.reason : undefined,
    scope: "scope" in error ? error.scope : undefined,
  };
}

const NO_THROW: Outcome = { code: "no throw", reason: undefined, scope: undefined };

function refusal(fn: () => unknown): Outcome {
  try {
    fn();
  } catch (error) {
    return outcomeOf(error);
  }
  return NO_THROW;
}

function rejection(promise: Promise<unknown>): Promise<Outcome> {
  return promise.then(() => NO_THROW, outcomeOf);
}

interface Booted {
  handle: RealEngineHandle;
  nav: GwenSceneNavigator;
}

/** Boots a real engine on `scenes` (the first one starts), runs `body`, disposes the engine in `finally`. */
async function withScenes<T>(
  scenes: SceneFactory[],
  body: (booted: Booted) => Promise<T>,
): Promise<T> {
  const first = scenes[0];
  if (first === undefined) throw new Error("no scene");
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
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
    return await body({ handle, nav });
  } finally {
    await handle.dispose();
  }
}

function entities(handle: RealEngineHandle): number {
  return handle.engine.getStats().entityCount;
}

function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error("the scene built nothing");
  return item;
}

describe("CORE:ACTOR_SPAWN_AFTER_SCOPE_END - disposed scope", () => {
  it("a captured useActor handle after a non-kept scene left throws reason disposed and spawns nothing", async () => {
    const handles: UnitHandle[] = [];
    const A = defineScene("ScopeEndA", () => {
      handles.push(unitHandle());
    });
    const B = defineScene("ScopeEndB", () => {});
    await withScenes([A, B], async ({ handle, nav }) => {
      await nav.replace("ScopeEndB", {});
      await handle.advance(1, STEP);
      const captured = last(handles);
      const before = entities(handle);
      const first = refusal(() => handle.engine.run(() => captured.spawn()));
      const second = refusal(() => handle.engine.run(() => captured.spawn()));
      expect({ first, second, spawned: entities(handle) - before }).toEqual({
        first: { code: CODE, reason: "disposed", scope: "ScopeEndA" },
        second: { code: CODE, reason: "disposed", scope: "ScopeEndA" },
        spawned: 0,
      });
    });
  });

  it("re-entry builds a new handle that spawns while the old handle throws", async () => {
    const handles: UnitHandle[] = [];
    const A = defineScene("ScopeEndA2", () => {
      handles.push(unitHandle());
    });
    const B = defineScene("ScopeEndB2", () => {});
    await withScenes([A, B], async ({ handle, nav }) => {
      const old = last(handles);
      await nav.replace("ScopeEndB2", {});
      await nav.replace("ScopeEndA2", {});
      const fresh = last(handles);
      const before = entities(handle);
      const spawned = handle.engine.run(() => fresh.spawn());
      const freshCount = entities(handle) - before;
      const refused = refusal(() => handle.engine.run(() => old.spawn()));
      expect({
        builds: handles.length,
        spawned: freshCount,
        alive: handle.engine.isAlive(spawned),
        refused,
      }).toEqual({
        builds: 2,
        spawned: 1,
        alive: true,
        refused: { code: CODE, reason: "disposed", scope: "ScopeEndA2" },
      });
    });
  });

  it("a usePrefab handle after its scene was disposed throws the code and spawns nothing", async () => {
    const handles: ReturnType<typeof prefabHandle>[] = [];
    const A = defineScene("ScopeEndPrefabA", () => {
      handles.push(prefabHandle());
    });
    const B = defineScene("ScopeEndPrefabB", () => {});
    await withScenes([A, B], async ({ handle, nav }) => {
      await nav.replace("ScopeEndPrefabB", {});
      await handle.advance(1, STEP);
      const captured = last(handles);
      const before = entities(handle);
      const out = refusal(() => handle.engine.run(() => captured.spawn({ v: 5 })));
      expect({ out, spawned: entities(handle) - before }).toEqual({
        out: { code: CODE, reason: "disposed", scope: "ScopeEndPrefabA" },
        spawned: 0,
      });
    });
  });

  it("useChildren().add after the parent actor was despawned throws the code", async () => {
    const kids: ChildrenHandle[] = [];
    const Owner = defineActor(tagged, () => {
      kids.push(useChildren());
      return {};
    });
    await withScenes([defineScene("ScopeEndKids", () => {})], async ({ handle }) => {
      const { engine } = handle;
      await engine.use(Unit._plugin);
      await engine.use(Owner._plugin);
      const id = engine.run(() => Owner._plugin.spawn());
      engine.run(() => Owner._plugin.despawn(id));
      const before = entities(handle);
      const out = refusal(() => engine.run(() => last(kids).add(Unit)));
      expect({ out: out.code, spawned: entities(handle) - before }).toEqual({
        out: CODE,
        spawned: 0,
      });
    });
  });
});

describe("CORE:ACTOR_SPAWN_AFTER_SCOPE_END - asleep keepAlive scene", () => {
  it("a captured spawn and spawnOnce while the kept scene sleeps throw reason asleep, then spawn after back", async () => {
    const handles: UnitHandle[] = [];
    const Town = defineScene(
      "ScopeEndTown",
      () => {
        handles.push(unitHandle());
      },
      { keepAlive: true },
    );
    const House = defineScene("ScopeEndHouse", () => {});
    await withScenes([Town, House], async ({ handle, nav }) => {
      await nav.push("ScopeEndHouse", {});
      await handle.advance(1, STEP);
      const captured = last(handles);
      const before = entities(handle);
      const spawn = refusal(() => handle.engine.run(() => captured.spawn()));
      const once = refusal(() => handle.engine.run(() => captured.spawnOnce()));
      const asleepSpawned = entities(handle) - before;
      await nav.back();
      const spawned = handle.engine.run(() => captured.spawn());
      const single = handle.engine.run(() => captured.spawnOnce());
      expect({
        spawn,
        once,
        asleepSpawned,
        spawned: handle.engine.isAlive(spawned),
        single: handle.engine.isAlive(single),
      }).toEqual({
        spawn: { code: CODE, reason: "asleep", scope: "ScopeEndTown" },
        once: { code: CODE, reason: "asleep", scope: "ScopeEndTown" },
        asleepSpawned: 0,
        spawned: true,
        single: true,
      });
    });
  });

  it("LayoutHandle.load while the owner scene sleeps rejects with reason asleep", async () => {
    const layouts: ReturnType<typeof lazyLevel>[] = [];
    const Town = defineScene(
      "ScopeEndLayoutTown",
      () => {
        layouts.push(lazyLevel());
      },
      { keepAlive: true },
    );
    const House = defineScene("ScopeEndLayoutHouse", () => {});
    await withScenes([Town, House], async ({ handle, nav }) => {
      await handle.engine.use(Unit._plugin);
      await nav.push("ScopeEndLayoutHouse", {});
      await handle.advance(1, STEP);
      const layout = last(layouts);
      const before = entities(handle);
      const out = await rejection(layout.load());
      expect({ out, spawned: entities(handle) - before, active: layout.active }).toEqual({
        out: { code: CODE, reason: "asleep", scope: "ScopeEndLayoutTown" },
        spawned: 0,
        active: false,
      });
    });
  });
});

describe("CORE:ACTOR_SPAWN_AFTER_SCOPE_END - which handles are refused", () => {
  it("a handle made with no scope is never refused while a scoped handle is", async () => {
    const scoped: UnitHandle[] = [];
    const A = defineScene("ScopeEndNoScopeA", () => {
      scoped.push(unitHandle());
    });
    const B = defineScene("ScopeEndNoScopeB", () => {});
    await withScenes([A, B], async ({ handle, nav }) => {
      await handle.engine.use(Unit._plugin);
      const bare = handle.engine.run(unitHandle);
      await nav.replace("ScopeEndNoScopeB", {});
      await handle.advance(1, STEP);
      const refused = refusal(() => handle.engine.run(() => last(scoped).spawn()));
      const before = entities(handle);
      const made = handle.engine.run(() => bare.spawn());
      expect({
        refused: refused.code,
        spawned: entities(handle) - before,
        alive: handle.engine.isAlive(made),
      }).toEqual({ refused: CODE, spawned: 1, alive: true });
    });
  });

  it("two engines: A's handle is refused after its scene left, B's handle spawns", async () => {
    const handlesA: UnitHandle[] = [];
    const handlesB: UnitHandle[] = [];
    const sceneOf = (name: string, into: UnitHandle[]): SceneFactory =>
      defineScene(name, () => {
        into.push(unitHandle());
      });
    await withScenes(
      [sceneOf("ScopeEndTwoA", handlesA), defineScene("ScopeEndTwoAOut", () => {})],
      async (a) => {
        await withScenes(
          [sceneOf("ScopeEndTwoB", handlesB), defineScene("ScopeEndTwoBOut", () => {})],
          async (b) => {
            await a.nav.replace("ScopeEndTwoAOut", {});
            await a.handle.advance(1, STEP);
            const refused = refusal(() => a.handle.engine.run(() => last(handlesA).spawn()));
            const before = entities(b.handle);
            const made = b.handle.engine.run(() => last(handlesB).spawn());
            expect({
              refused,
              spawned: entities(b.handle) - before,
              alive: b.handle.engine.isAlive(made),
            }).toEqual({
              refused: { code: CODE, reason: "disposed", scope: "ScopeEndTwoA" },
              spawned: 1,
              alive: true,
            });
          },
        );
      },
    );
  });
});
