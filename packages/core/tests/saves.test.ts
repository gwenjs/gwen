/**
 * @file After a save, the new code of an actor takes over its held name. The held code stays while
 * one of its builds is not saved. Real engines, dev only.
 */

import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginEngine, GwenPluginName } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";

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
  stopEngines,
} from "./scene/support/scene-nav-harness.js";
import { actor, spawned, tagOf } from "./support/actor-names.js";

// `requires.plugins` takes a registry name.
declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    savesKit: {};
  }
}

afterEach(stopEngines);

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
