/**
 * @file A save replaces the pool of a left scene or a plugin, and destroys the actors of the old one.
 * A pool code that nobody saved still holds stays. Real engines, dev only.
 */

import { definePlugin } from "@gwenjs/kit/plugin";
import { GwenError, type GwenPluginEngine } from "@gwenjs/schema";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defineActor, onDestroy } from "../src/actor/runtime/define-actor.js";
import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import * as bootstrap from "../src/bootstrap.js";
import { onCleanup } from "../src/cleanup-context.js";
import type { EntityId } from "../src/engine/engine-api.js";
import type { GwenEngine } from "../src/engine/types/engine.js";
import { hotReplacePlugin, hotReplaceScene } from "../src/hmr-entry.js";
import { defineScene } from "../src/scene/runtime/define-scene.js";
import type { SceneFactory } from "../src/scene/runtime/define-scene.js";
import { onEnter } from "../src/scene/runtime/scene-context.js";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  stopEngines,
} from "./scene/support/scene-nav-harness.js";
import { actor, failuresOf, Prefab, tagOf, type Tagged } from "./support/actor-names.js";

/** The engines of a lean module graph, which `stopEngines` does not know. */
const leanEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const engine of leanEngines.splice(0)) await engine.stop();
  await stopEngines();
});

type Actor = ReturnType<typeof actor>;

/** A pool of `hero`. `global`: its actors live past the scene. */
function poolOf(hero: Actor, scope?: "global") {
  return defineActorPool(hero, scope === undefined ? { size: 3 } : { size: 3, scope });
}

type Pooled = readonly [ReturnType<typeof poolOf>, Actor];

/** A new pool of a new `hero` whose api says `tag`. */
function pooled(tag: string, scope?: "global"): Pooled {
  const hero = actor("hero", tag);
  return [poolOf(hero, scope), hero];
}

/** A scene `name` that acquires one actor of each pool on enter and records its code. */
function sceneOf(name: string, tags: unknown[], ...pools: Pooled[]): SceneFactory {
  return defineScene(name, () => {
    const handles = pools.map(([pool, hero]) => [useActorPool(pool), hero] as const);
    onEnter(() => {
      for (const [handle, hero] of handles) tags.push(tagOf(hero, () => handle.acquire()));
    });
  });
}

/** Which code built the actor acquired from the pool outside any scene, or the error code. */
function acquired(engine: GwenEngine, [pool, hero]: Pooled): string | undefined {
  return engine.run(() => tagOf(hero, () => useActorPool(pool).acquire()));
}

/** A plugin that installs the actor of a pool, then the pool. */
function kitOf([pool, hero]: Pooled) {
  return definePlugin(() => ({
    name: "poolKit",
    async setup(engine: GwenPluginEngine) {
      await engine.use(hero.plugin);
      await engine.use(pool.plugin);
    },
  }))();
}

/**
 * A lean scene holds the pool of a plugin, then the plugin is saved. A lean scene is never built
 * again: which code its handle acquires afterwards, or the error code.
 */
async function leanSceneAfterPluginSave(): Promise<unknown> {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const lean = await import("../src/bootstrap.js");
  const node = await import("../src/node.js");
  const scenes = await import("../src/scene-entry.js");
  const actors = await import("../src/actor/index.js");
  const hmr = await import("../src/hmr-entry.js");
  const stub = await import("./helpers/stub-component.js");
  const Hp = actors.definePrefab([{ def: stub.stubValue("LeanPoolHp"), defaults: { value: 1 } }]);
  const hero = actors.defineActor("hero", Hp, (): Tagged => ({ tag: "lean" }));
  const fresh = (): Pooled => [actors.defineActorPool(hero, { size: 3 }), hero];
  const held = fresh();
  const engine = await node.createEngine({ maxEntities: 64 });
  leanEngines.push(engine);
  await engine.startExternal();
  await engine.use(kitOf(held));
  let acquire = (): EntityId | undefined => undefined;
  const Level = scenes.defineScene("Level", () => {
    const pool = actors.useActorPool(held[0]);
    scenes.onEnter(() => void (acquire = () => pool.acquire()));
  });
  await lean.startScenes(engine, manifestOf(Level), "Level");

  await hmr.hotReplacePlugin(engine, "poolKit", kitOf(fresh()));

  // A lean scene is never built again: the pool it holds stays.
  let said: unknown;
  try {
    const id = engine.run(acquire);
    said = id === undefined ? undefined : hero._instances.get(id)?.api?.tag;
  } catch (error) {
    said = error instanceof GwenError ? error.code : String(error);
  }
  return said;
}

const menu = defineScene("Menu", () => {});

/** The navigator of `engine`, started on `Menu` with `scenes`. */
async function onMenu(engine: GwenEngine, ...scenes: SceneFactory[]) {
  await bootstrap.startScenes(engine, manifestOf(menu, ...scenes), "Menu");
  return navigatorOf(engine);
}

/** Enter `name` then leave it: its pools stay installed. */
async function visit(navigator: ReturnType<typeof navigatorOf>, name: string): Promise<void> {
  await navigator.replace(name);
  await navigator.replace("Menu");
}

describe.runIf(__GWEN_DEV__)("a save of the code of a held pool", () => {
  it("left pool rebuilt", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old"));
    const navigator = await onMenu(await boot(), Level);
    await visit(navigator, "Level");

    await hotReplaceScene(Level, sceneOf("Level", tags, pooled("new")));
    await navigator.replace("Level");

    expect(tags).toEqual(["old", "new"]);
  });

  it("saved twice", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old"));
    const navigator = await onMenu(await boot(), Level);
    await visit(navigator, "Level");

    const Next = sceneOf("Level", tags, pooled("new"));
    await hotReplaceScene(Level, Next);
    await visit(navigator, "Level");
    await hotReplaceScene(Next, sceneOf("Level", tags, pooled("newer")));
    await navigator.replace("Level");

    expect(tags).toEqual(["old", "new", "newer"]);
  });

  it("shared pool", async () => {
    const tags: unknown[] = [];
    const before = pooled("old");
    const Level = sceneOf("Level", tags, before);
    const Other = sceneOf("Other", tags, before);
    const navigator = await onMenu(await boot(), Level, Other);
    await visit(navigator, "Level");
    await visit(navigator, "Other");

    // The pool file is saved: both scenes that import it are built again.
    const after = pooled("new");
    await hotReplaceScene(Level, sceneOf("Level", tags, after));
    await hotReplaceScene(Other, sceneOf("Other", tags, after));
    await visit(navigator, "Level");
    await visit(navigator, "Other");

    expect(tags).toEqual(["old", "old", "new", "new"]);

    // A saved factory that asks for the held pool beside another one keeps it.
    const Both = sceneOf("Level", tags, [poolOf(after[1]), after[1]], after);
    await hotReplaceScene(Other, sceneOf("Other", tags));
    await hotReplaceScene(Level, Both);
    await navigator.replace("Level");
    expect(tags.slice(4)).toEqual(["CORE:ACTOR_PLUGIN_NOT_READY", "new"]);
  });

  it("plugin saved twice", async () => {
    const engine = await boot();
    const first = pooled("old");
    await engine.use(kitOf(first));
    const tags = [acquired(engine, first)];

    for (const tag of ["new", "newer"]) {
      const next = pooled(tag);
      await hotReplacePlugin(engine, "poolKit", kitOf(next));
      tags.push(acquired(engine, next));
    }

    expect(tags).toEqual(["old", "new", "newer"]);
  });

  it("global destroyed", async () => {
    let destroyed = 0;
    const Hero = defineActor("hero", Prefab, (): Tagged => {
      onDestroy(() => void destroyed++);
      return { tag: "hero" };
    });
    const tags: unknown[] = [];
    const old: EntityId[] = [];
    const Pool = poolOf(Hero, "global");
    const Level = defineScene("Level", () => {
      const pool = useActorPool(Pool);
      onEnter(() => {
        old.push(pool.acquire(), pool.acquire(), pool.acquire());
        // Released at the end of the frame: two in use and one waiting.
        for (const id of old.slice(2)) pool.release(id);
      });
    });
    const engine = await boot();
    const navigator = await onMenu(engine, Level);
    await navigator.replace("Level");
    await frames(engine, 1);
    await navigator.replace("Menu");

    // The pool file alone is saved: the actor is the same definition.
    await hotReplaceScene(Level, sceneOf("Level", tags, [poolOf(Hero, "global"), Hero]));
    await navigator.replace("Level");

    expect({
      tags,
      destroyed,
      alive: old.filter((id) => engine.isAlive(id)),
      entities: engine.getStats().entityCount,
    }).toEqual({ tags: ["hero"], destroyed: 3, alive: [], entities: 1 });
  });

  it("cleanup throws", async () => {
    const Hero = defineActor("hero", Prefab, (): Tagged => {
      onCleanup(() => {
        throw new Error("stuck");
      });
      return { tag: "hero" };
    });
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, [poolOf(Hero, "global"), Hero]);
    const engine = await boot();
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");
    const { bus } = failuresOf(engine);

    await hotReplaceScene(Level, sceneOf("Level", tags, [poolOf(Hero, "global"), Hero]));
    await navigator.replace("Level");

    expect(tags).toEqual(["hero", "hero"]);
    expect(bus.map((event) => String(event.error))).toContain("Error: stuck");
  });

  it("both left", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old", "global"));
    const one = await boot();
    const two = await boot();
    const first = await onMenu(one, Level);
    const second = await onMenu(two, Level);
    await first.replace("Level");
    await second.replace("Level");
    const Live = sceneOf("Level", tags, pooled("new", "global"));
    await hotReplaceScene(Level, Live);
    await first.replace("Menu");
    await second.replace("Menu");

    await hotReplaceScene(Live, sceneOf("Level", tags, pooled("newer", "global")));
    await first.replace("Level");
    // Engine two keeps the actor of its old pool until its own visit.
    const between = [one.getStats().entityCount, two.getStats().entityCount];
    await second.replace("Level");

    expect(tags).toEqual(["old", "old", "new", "new", "newer", "newer"]);
    expect([between, [one.getStats().entityCount, two.getStats().entityCount]]).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it("one live engine", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old", "global"));
    const one = await boot();
    const two = await boot();
    const first = await onMenu(one, Level);
    const second = await onMenu(two, Level);
    await first.replace("Level");
    await visit(second, "Level");

    await hotReplaceScene(Level, sceneOf("Level", tags, pooled("new", "global")));
    await second.replace("Level");

    expect(tags).toEqual(["old", "old", "new", "new"]);
    expect([one.getStats().entityCount, two.getStats().entityCount]).toEqual([1, 1]);
  });

  it("unrelated save, pool", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old", "global"));
    const Unrelated = sceneOf("Unrelated", tags);
    const engine = await boot();
    const navigator = await onMenu(engine, Level, Unrelated);
    await visit(navigator, "Level");

    await hotReplaceScene(Unrelated, sceneOf("Unrelated", tags));
    await visit(navigator, "Level");
    // The same pool: the actor of the first visit is still there.
    expect([tags, engine.getStats().entityCount]).toEqual([["old", "old"], 2]);

    await hotReplaceScene(Level, sceneOf("Level", tags, pooled("new", "global")));
    await navigator.replace("Level");
    expect(tags.at(-1)).toBe("new");
  });

  it("unsaved code", async () => {
    const tags: unknown[] = [];
    const game = pooled("held", "global");
    const second: Pooled = [poolOf(game[1], "global"), game[1]];
    const engine = await boot();
    await engine.use(game[1].plugin);
    await engine.use(game[0].plugin);
    // Nobody saved: a second pool of the name is not installed.
    await engine.use(second[0].plugin);
    expect(acquired(engine, second)).toBe("CORE:ACTOR_PLUGIN_NOT_READY");

    const npc = actor("npc", "npc-old");
    const Level = sceneOf("Level", tags, game, [poolOf(npc), npc]);
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");

    const next = actor("npc", "npc-new");
    const Next = sceneOf("Level", tags, pooled("hero-new"), [poolOf(next), next]);
    await hotReplaceScene(Level, Next);
    await navigator.replace("Level");

    // Only the scene holds the pool of `npc`, the game holds the pool of `hero`.
    expect(tags).toEqual(["held", "npc-old", "CORE:ACTOR_PLUGIN_NOT_READY", "npc-new"]);
    expect(acquired(engine, game)).toBe("held");
  });

  it("unsaved scene", async () => {
    const tags: unknown[] = [];
    const hero = actor("hero", "hero");
    const fresh = (): Pooled => [poolOf(hero, "global"), hero];
    const held = fresh();
    const Level = sceneOf("Level", tags, held);
    const Other = sceneOf("Other", tags, fresh());
    const navigator = await onMenu(await boot(), Level, Other);
    await visit(navigator, "Level");

    await hotReplaceScene(Other, sceneOf("Other", tags, fresh()));
    await visit(navigator, "Other");
    // Level is not saved: its pool stays, the one of Other is refused.
    expect(tags).toEqual(["hero", "CORE:ACTOR_PLUGIN_NOT_READY"]);
    await hotReplaceScene(Level, sceneOf("Level", tags, fresh()));
    await navigator.replace("Level");
    expect(tags.at(-1)).toBe("hero");

    // The same with a plugin that holds the pool, not saved.
    const plugged = await boot();
    const kit = fresh();
    await plugged.use(kitOf(kit));
    const World = sceneOf("Level", tags, fresh());
    const second = await onMenu(plugged, World);
    await visit(second, "Level");
    await hotReplaceScene(World, sceneOf("Level", tags, fresh()));
    await second.replace("Level");
    expect([tags.at(-1), acquired(plugged, kit)]).toEqual(["CORE:ACTOR_PLUGIN_NOT_READY", "hero"]);
    const saved = fresh();
    await hotReplacePlugin(plugged, "poolKit", kitOf(saved));
    // The plugin is saved: its new pool takes over.
    expect(acquired(plugged, saved)).toBe("hero");
    expect(await leanSceneAfterPluginSave()).toBe("lean");
  });

  it("plugin and left scene", async () => {
    const tags: unknown[] = [];
    const before = pooled("old");
    const Level = sceneOf("Level", tags, before);
    const engine = await boot();
    await engine.use(kitOf(before));
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");

    // The pool file is saved: the plugin swap applies first, then the scene swap.
    const moved: Pooled = [poolOf(before[1]), before[1]];
    const Moved = sceneOf("Level", tags, moved);
    await hotReplacePlugin(engine, "poolKit", kitOf(moved));
    await hotReplaceScene(Level, Moved);
    const seen = [acquired(engine, moved)];

    // The scene holds the pool again, then the actor file is saved.
    await visit(navigator, "Level");
    const after = pooled("new");
    await hotReplacePlugin(engine, "poolKit", kitOf(after));
    await hotReplaceScene(Moved, sceneOf("Level", tags, after));
    seen.push(acquired(engine, after));

    expect(seen).toEqual(["old", "new"]);
  });

  it("refused, then saved again", async () => {
    const tags: unknown[] = [];
    const before = pooled("old");
    const Level = sceneOf("Level", tags, before);
    const engine = await boot();
    await engine.use(kitOf(before));
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");

    // The plugin is saved twice while the scene still holds the old pool: only its last code counts.
    await hotReplacePlugin(engine, "poolKit", kitOf(pooled("new")));
    const last = pooled("newer");
    await hotReplacePlugin(engine, "poolKit", kitOf(last));
    await hotReplaceScene(Level, sceneOf("Level", tags, last));

    expect(acquired(engine, last)).toBe("newer");
  });

  it("game ask refused", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, pooled("old"));
    const engine = await boot();
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");
    // The game asks for a second pool of the name: refused, and never asked again for it.
    await engine.use(pooled("game")[0].plugin);

    await hotReplaceScene(Level, sceneOf("Level", tags, pooled("new")));
    await navigator.replace("Level");

    expect(tags).toEqual(["old", "new"]);
  });
});
