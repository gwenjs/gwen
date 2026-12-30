/**
 * @file After a save, the new code of an actor takes over its held name. The held code stays while
 * one of its builds is not saved. Real engines, dev only.
 */

import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginEngine, GwenPluginName } from "@gwenjs/schema";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import { useActor } from "../src/actor/runtime/use-actor.js";
import * as bootstrap from "../src/bootstrap.js";
import type { GwenEngine } from "../src/engine/types/engine.js";
import { hotReplacePlugin, hotReplaceScene, hotReplaceZone } from "../src/hmr-entry.js";
import { defineScene } from "../src/scene/runtime/define-scene.js";
import type { SceneFactory } from "../src/scene/runtime/define-scene.js";
import { onEnter } from "../src/scene/runtime/scene-context.js";
import { defineZone, useZones } from "../src/zone-entry.js";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./scene/support/scene-nav-harness.js";
import { actor, expectTwin, spawned, tagOf } from "./support/actor-names.js";

// `requires.plugins` takes a registry name.
declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    savesKit: {};
  }
}

/** The engines of a lean module graph, which `stopEngines` does not know. */
const leanEngines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const engine of leanEngines.splice(0)) await engine.stop();
  await stopEngines();
});

type Actor = ReturnType<typeof actor>;

/** A scene that spawns one actor of each of `definitions` on enter and records its code. */
function sceneOf(name: string, tags: unknown[], ...definitions: Actor[]): SceneFactory {
  return defineScene(name, () => {
    const handles = definitions.map((definition) => [definition, useActor(definition)] as const);
    onEnter(() => {
      for (const [definition, handle] of handles) {
        tags.push(tagOf(definition, () => handle.spawn()));
      }
    });
  });
}

const menu = defineScene("Menu", () => {});

/** A zone around the focus: its setup spawns one actor of `hero` and records its code. */
function zoneOf(name: string, tags: unknown[], hero: Actor) {
  return defineZone(name, {
    area: { x: 0, y: 0, width: 100, height: 100 },
    setup: () => {
      const handle = useActor(hero);
      tags.push(tagOf(hero, () => handle.spawn()));
    },
  });
}

/** A scene that streams `zones`. */
function worldOf(...zones: ReturnType<typeof zoneOf>[]): SceneFactory {
  return defineScene("World", () => {
    useZones(zones, { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });
  });
}

/** A plugin `name` whose setup uses the actor `hero`. */
function pluginOf(name: string, hero: Actor, ...plugins: GwenPluginName[]) {
  return definePlugin(() => ({
    name,
    requires: { plugins },
    async setup(engine: GwenPluginEngine) {
      await Promise.resolve();
      await engine.use(hero.plugin);
    },
  }))();
}

/** Two engines on one page, each with the navigator of its own scenes. */
async function twoOnMenu(...scenes: SceneFactory[]) {
  const one = await boot();
  const two = await boot();
  return { one, first: await onMenu(one, ...scenes), second: await onMenu(two, ...scenes) };
}

/** The navigator of `engine`, started on `Menu` with `scenes`. */
async function onMenu(engine: GwenEngine, ...scenes: SceneFactory[]) {
  await bootstrap.startScenes(engine, manifestOf(menu, ...scenes), "Menu");
  return navigatorOf(engine);
}

/** Enter `name` then leave it: its actors stay installed. */
async function visit(navigator: ReturnType<typeof navigatorOf>, name: string): Promise<void> {
  await navigator.replace(name);
  await navigator.replace("Menu");
}

describe.runIf(__GWEN_DEV__)("the saved code of a held actor name", () => {
  it("left scene", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "old"));
    const navigator = await onMenu(await boot(), Level);
    await visit(navigator, "Level");

    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await navigator.replace("Level");

    expect(tags).toEqual(["old", "new"]);
  });

  it("never built scene", async () => {
    const tags: unknown[] = [];
    const Shared = actor("hero", "old");
    const A = sceneOf("A", tags, Shared);
    const B = sceneOf("B", tags, Shared);
    const navigator = await onMenu(await boot(), A, B);
    await visit(navigator, "A");

    // The shared file is saved: both scene files run again.
    const Saved = actor("hero", "new");
    await hotReplaceScene(A, sceneOf("A", tags, Saved));
    await hotReplaceScene(B, sceneOf("B", tags, Saved));
    await navigator.replace("B");

    expect(tags).toEqual(["old", "new"]);
  });

  it("zone save", async () => {
    const tags: unknown[] = [];
    const engine = await boot();
    const navigator = await onMenu(engine, worldOf(zoneOf("Forest", tags, actor("hero", "old"))));
    await navigator.replace("World");
    await frames(engine, 4);

    await hotReplaceZone(zoneOf("Forest", tags, actor("hero", "new")));
    await frames(engine, 4);

    expect(tags).toEqual(["old", "new"]);
  });

  it("two zones hold", async () => {
    const tags: unknown[] = [];
    const Held = actor("hero", "held");
    const World = worldOf(zoneOf("Forest", tags, Held), zoneOf("Cave", tags, Held));
    const engine = await boot();
    const navigator = await onMenu(engine, World);
    await navigator.replace("World");
    await frames(engine, 4);

    await hotReplaceZone(zoneOf("Forest", tags, actor("hero", "twin")));
    await frames(engine, 4);
    // `Cave` is not saved.
    expect(engine.run(() => spawned(Held))).toBe("held");

    // The scene file saved while left replaces what its zones held.
    await navigator.replace("Menu");
    const New = actor("hero", "new");
    await hotReplaceScene(World, worldOf(zoneOf("Forest", tags, New), zoneOf("Cave", tags, New)));
    await navigator.replace("World");
    await frames(engine, 4);
    expect(tags.slice(-2)).toEqual(["new", "new"]);
  });

  it("plugin save", async () => {
    const New = actor("hero", "new");
    const engine = await boot();
    await engine.use(pluginOf("savesKit", actor("hero", "old")));

    await hotReplacePlugin(engine, "savesKit", pluginOf("savesKit", New));

    expect(engine.run(() => spawned(New))).toBe("new");
  });

  it("dependent plugin holds", async () => {
    const Held = actor("hero", "held");
    const engine = await boot();
    await engine.use(pluginOf("savesKit", Held));
    await engine.use(pluginOf("member", Held, "savesKit"));

    // `member` is installed again around the swap of `savesKit`, but it is not saved.
    await hotReplacePlugin(engine, "savesKit", pluginOf("savesKit", actor("hero", "twin")));
    expect(engine.run(() => spawned(Held))).toBe("held");

    const New = actor("hero", "new");
    await hotReplacePlugin(engine, "member", pluginOf("member", New, "savesKit"));
    expect(engine.run(() => spawned(New))).toBe("new");
  });

  it("two engines, the other in the scene", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "old"));
    const { first, second } = await twoOnMenu(Level);
    await visit(first, "Level");

    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await second.replace("Level");
    await visit(first, "Level");
    await second.replace("Menu");
    await second.replace("Level");

    expect(tags).toEqual(["old", "new", "new", "new"]);
  });

  it("two engines, the other left", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "old"));
    const { first, second } = await twoOnMenu(Level);
    await visit(first, "Level");

    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await visit(second, "Level");
    await first.replace("Level");
    await second.replace("Level");

    expect(tags).toEqual(["old", "new", "new", "new"]);
  });

  it("two engines, both with live actors", async () => {
    const tags: unknown[] = [];
    const Old = actor("hero", "old");
    const Level = sceneOf("Level", tags, Old);
    const { one, first, second } = await twoOnMenu(Level);
    await visit(first, "Level");
    // The game of the first engine spawns one itself: it outlives the scene.
    const kept = one.run(() => Old._plugin.spawn());

    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await second.replace("Level");
    await visit(first, "Level");
    await second.replace("Menu");
    await second.replace("Level");
    expect(tags.at(-1)).toBe("new");
    expect(one.run(() => Old._instances.get(kept)?.api?.tag)).toBe("old");

    one.run(() => Old._plugin.despawn(kept));
    await first.replace("Level");
    expect(tags.at(-1)).toBe("new");
  });

  it("unrelated save", async () => {
    const tags: unknown[] = [];
    const Held = actor("hero", "held");
    const Level = sceneOf("Level", tags, Held);
    const Other = sceneOf("Other", tags, actor("hero", "other"));
    const Unrelated = sceneOf("Unrelated", tags);
    const engine = await boot();
    const navigator = await onMenu(engine, Level, Other, Unrelated);
    await visit(navigator, "Level");

    await hotReplaceScene(Unrelated, sceneOf("Unrelated", tags));
    await visit(navigator, "Other");
    expect(engine.run(() => spawned(Held))).toBe("held");

    // Its only holder is saved: the new code takes over.
    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await navigator.replace("Level");
    expect(tags.at(-1)).toBe("new");
  });

  it("direct use holds", async () => {
    const tags: unknown[] = [];
    const Hero = actor("hero", "held");
    const Level = sceneOf("Level", tags, Hero, actor("npc", "npc-old"));
    const engine = await boot();
    await engine.use(Hero.plugin);
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");

    const Npc = actor("npc", "npc-new");
    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "hero-new"), Npc));
    await navigator.replace("Level");

    // Only the scene holds `npc`, the game holds `hero` too.
    expect(engine.run(() => [spawned(Hero), spawned(Npc)])).toEqual(["held", "npc-new"]);
  });

  it("held beside twin", async () => {
    const tags: unknown[] = [];
    const Held = actor("hero", "held");
    const Level = sceneOf("Level", tags, Held);
    const navigator = await onMenu(await boot(), Level);
    await visit(navigator, "Level");

    // The saved factory asks for the new definition first, then for the held one.
    const Both = sceneOf("Level", tags, actor("hero", "twin"), Held);
    await hotReplaceScene(Level, Both);
    await visit(navigator, "Level");
    expect(tags.at(-1)).toBe("held");

    await hotReplaceScene(Both, sceneOf("Level", tags, actor("hero", "new")));
    await navigator.replace("Level");
    expect(tags.at(-1)).toBe("new");
  });

  it("left pool save", async () => {
    const tags: unknown[] = [];
    const pooled = (hero: Actor) => {
      const Pool = defineActorPool(hero, { size: 1 });
      return defineScene("Level", () => {
        const pool = useActorPool(Pool);
        onEnter(() => void tags.push(tagOf(hero, () => pool.acquire())));
      });
    };
    const Level = pooled(actor("hero", "old"));
    const navigator = await onMenu(await boot(), Level);
    await visit(navigator, "Level");

    await hotReplaceScene(Level, pooled(actor("hero", "new")));

    expect(await rejectionOf(navigator.replace("Level"))).toMatchObject({ ok: true });
    expect(tags).toHaveLength(2);
    // Another engine saw no save.
    const other = await boot();
    await other.use(actor("hero", "one").plugin);
    expectTwin(await rejectionOf(other.use(actor("hero", "two").plugin)));
  });

  it("lean save", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    const lean = await import("../src/bootstrap.js");
    const node = await import("../src/node.js");
    const scenes = await import("../src/scene-entry.js");
    const actors = await import("../src/actor/index.js");
    const hmr = await import("../src/hmr-entry.js");
    const stub = await import("./helpers/stub-component.js");
    const Prefab = actors.definePrefab([
      { def: stub.stubValue("LeanSaveHp"), defaults: { value: 1 } },
    ]);
    const make = () => actors.defineActor("hero", Prefab, () => ({}));
    const boot = async () => {
      const engine = await node.createEngine({ maxEntities: 64 });
      leanEngines.push(engine);
      await engine.startExternal();
      return engine;
    };
    const levelOf = (hero: ReturnType<typeof make>) =>
      scenes.defineScene("LeanSave", () => {
        actors.useActor(hero);
      });
    const engine = await boot();
    const Level = levelOf(make());
    await lean.startScenes(engine, (registry) => registry.register(Level), "LeanSave");

    await hmr.hotReplaceScene(Level, levelOf(make()));

    expect(await rejectionOf(engine.use(make().plugin))).toBeUndefined();
    // A saved plugin whose setup uses another definition installs too.
    await engine.unuse("hero");
    await engine.use(make().plugin);
    await engine.use(definePlugin(() => ({ name: "savesKit", setup() {} }))());
    const Kit = definePlugin(() => ({
      name: "savesKit",
      async setup(setup: GwenPluginEngine) {
        await setup.use(make().plugin);
      },
    }))();
    const report = await hmr.hotReplacePlugin(engine, "savesKit", Kit);
    expect(report).toEqual({ status: "applied", kind: "plugin", name: "savesKit", count: 1 });
    // An engine whose lean scene never entered still refuses.
    const other = await boot();
    await other.use(make().plugin);
    expectTwin(await rejectionOf(other.use(make().plugin)));
  });

  /** A zone around the focus whose setup uses `hero` and spawns nothing. */
  function quietZone(name: string, hero: Actor, built: string[]) {
    return defineZone(name, {
      area: { x: 0, y: 0, width: 100, height: 100 },
      setup: () => {
        useActor(hero);
        built.push(name);
      },
    });
  }

  /** An engine that saw no save refuses a second definition of a name. */
  async function expectRefusedElsewhere(): Promise<void> {
    const other = await boot();
    await other.use(actor("hero", "one").plugin);
    expectTwin(await rejectionOf(other.use(actor("hero", "two").plugin)));
  }

  it("unbuilt zone save", async () => {
    const tags: unknown[] = [];
    const built: string[] = [];
    const Old = actor("hero", "old");
    const World = worldOf(quietZone("Unbuilt", Old, built));
    const Level = sceneOf("Level", tags, Old);
    const engine = await boot();
    const failures: string[] = [];
    engine.errors.on((event) => void failures.push(event.code));
    const navigator = await onMenu(engine, World, Level);

    // The actor file is saved. No scene was entered: `World` keeps its zone of before.
    const New = actor("hero", "new");
    await hotReplaceZone(quietZone("Unbuilt", New, built));
    await hotReplaceScene(Level, sceneOf("Level", tags, New));
    await navigator.replace("Level");
    await navigator.replace("World");
    await frames(engine, 4);

    expect(built).toEqual(["Unbuilt"]);
    expect(failures).toEqual([]);
    expect(tags).toEqual(["new"]);
    await expectRefusedElsewhere();
  });

  it("unbuilt zone first", async () => {
    const tags: unknown[] = [];
    const built: string[] = [];
    const Old = actor("hero", "old");
    const World = worldOf(quietZone("Early", Old, built));
    const Level = sceneOf("Level", tags, Old);
    const engine = await boot();
    const navigator = await onMenu(engine, World, Level);

    const New = actor("hero", "new");
    await hotReplaceZone(quietZone("Early", New, built));
    await hotReplaceScene(Level, sceneOf("Level", tags, New));
    // The zone of before installs the old code first.
    await navigator.replace("World");
    await frames(engine, 4);

    expect(built).toEqual(["Early"]);
    expect(await rejectionOf(navigator.replace("Level"))).toMatchObject({ ok: true });
    expect(tags).toEqual(["CORE:ACTOR_PLUGIN_NOT_READY"]);
    await expectRefusedElsewhere();
  });

  it("twin after save", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "old"));
    const engine = await boot();
    const navigator = await onMenu(engine, Level);
    await visit(navigator, "Level");
    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await navigator.replace("Level");

    // A name no build held before the save.
    await engine.use(actor("npc", "first").plugin);

    expectTwin(await rejectionOf(engine.use(actor("npc", "second").plugin)), "npc");
    expect(tags).toEqual(["old", "new"]);
  });

  it("same use is silent", async () => {
    const warns: string[] = [];
    const engine = await boot({
      debug: true,
      logger: {
        providers: [
          {
            handle(entry) {
              if (entry.level === "warn") warns.push(entry.message);
            },
          },
        ],
      },
    });
    const Hero = actor("hero", "one");
    const first = engine.use(Hero.plugin);
    // The install warns of the actor's own keys. Only what comes after is under test.
    warns.length = 0;

    await Promise.all([first, engine.use(Hero.plugin)]);
    await engine.use(Hero.plugin);

    expect(warns).toEqual([]);
  });
});
