/**
 * @file A hot reload is not a second actor: the saved code takes the name its builds held. A real
 * twin stays refused. Real engines, dev only.
 */

import { definePlugin } from "@gwenjs/kit/plugin";
import { afterEach, describe, expect, it } from "vitest";

import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import { useActor } from "../src/actor/runtime/use-actor.js";
import * as bootstrap from "../src/bootstrap.js";
import {
  hotReplaceActor,
  hotReplacePlugin,
  hotReplaceScene,
  hotReplaceZone,
} from "../src/hmr-entry.js";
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

afterEach(stopEngines);

type Actor = ReturnType<typeof actor>;

const AREA = { x: 0, y: 0, width: 100, height: 100 };
const AT_CENTRE = { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 };

/** A scene that spawns one actor of each of `definitions` on enter. */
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

/** A started engine whose navigator holds `scenes` and `Menu`, on `Menu`. */
async function onMenu(...scenes: SceneFactory[]) {
  const engine = await boot();
  await bootstrap.startScenes(engine, manifestOf(menu, ...scenes), "Menu");
  return engine;
}

/** What a game that defines another `name` gets from `engine`. */
function twinOf(engine: Awaited<ReturnType<typeof boot>>, name = "hero"): Promise<unknown> {
  return rejectionOf(engine.use(actor(name, "twin").plugin));
}

describe.runIf(__GWEN_DEV__)("new code under a held actor name", () => {
  it("actor then scene", async () => {
    const tags: unknown[] = [];
    const Old = actor("hero", "old");
    const New = actor("hero", "new");
    const Level = sceneOf("Level", tags, Old);
    const engine = await onMenu(Level);
    await navigatorOf(engine).replace("Level");

    await hotReplaceActor(Old, New);
    const report = await hotReplaceScene(Level, sceneOf("Level", tags, New));

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["old", "new"]);
    expectTwin(await twinOf(engine));
  });

  it("scene then actor", async () => {
    const tags: unknown[] = [];
    const Old = actor("hero", "old");
    const New = actor("hero", "new");
    const Level = sceneOf("Level", tags, Old);
    const engine = await onMenu(Level);
    await navigatorOf(engine).replace("Level");

    const report = await hotReplaceScene(Level, sceneOf("Level", tags, New));
    await hotReplaceActor(Old, New);

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["old", "new"]);
    expect(spawned(New)).toBe("new");
    expectTwin(await twinOf(engine));
  });

  it("pool save", async () => {
    const tags: unknown[] = [];
    const level = (tag: string) => {
      const Hero = actor("hero", tag);
      const Pool = defineActorPool(Hero, { size: 2 });
      return defineScene("Level", () => {
        const pool = useActorPool(Pool);
        onEnter(() => void tags.push(tagOf(Hero, () => pool.acquire())));
      });
    };
    const Level = level("old");
    const engine = await onMenu(Level);
    await navigatorOf(engine).replace("Level");

    const report = await hotReplaceScene(Level, level("new"));

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["old", "new"]);
    expectTwin(await twinOf(engine));
  });

  it("deps save", async () => {
    const tags: unknown[] = [];
    const make = (tag: string) => {
      const Bullet = actor("bullet", `bullet-${tag}`);
      const Hero = actor("hero", `hero-${tag}`, { deps: [Bullet] });
      return { Bullet, Level: sceneOf("Level", tags, Hero) };
    };
    const old = make("old");
    const next = make("new");
    const engine = await onMenu(old.Level);
    await navigatorOf(engine).replace("Level");

    const report = await hotReplaceScene(old.Level, next.Level);

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["hero-old", "hero-new"]);
    expect(spawned(next.Bullet)).toBe("bullet-new");
    expectTwin(await twinOf(engine, "bullet"), "bullet");
  });

  it("parent swap", async () => {
    const tags: unknown[] = [];
    const Bullet = actor("bullet", "bullet-old");
    const Hero = actor("hero", "hero-old", { deps: [Bullet] });
    const NextBullet = actor("bullet", "bullet-new");
    const NextHero = actor("hero", "hero-new", { deps: [NextBullet] });
    const Level = sceneOf("Level", tags, Hero);
    const engine = await onMenu(Level);
    await navigatorOf(engine).replace("Level");

    await hotReplaceActor(Hero, NextHero);
    const report = await hotReplaceScene(Level, sceneOf("Level", tags, NextHero, NextBullet));

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["hero-old", "hero-new", "bullet-new"]);
    expectTwin(await twinOf(engine, "bullet"), "bullet");
  });

  it("swapped dep", async () => {
    const tags: unknown[] = [];
    const Bullet = actor("bullet", "bullet-old");
    const Hero = actor("hero", "hero", { deps: [Bullet] });
    const NextBullet = actor("bullet", "bullet-new");
    await hotReplaceActor(Bullet, NextBullet);
    const engine = await onMenu(sceneOf("Level", tags, Hero, NextBullet));

    await navigatorOf(engine).replace("Level");

    expect(tags).toEqual(["hero", "bullet-new"]);
    expectTwin(await twinOf(engine, "bullet"), "bullet");
  });

  it("plugin save", async () => {
    const kitOf = (hero: Actor) =>
      definePlugin(() => ({
        name: "kit",
        async setup(engine) {
          await Promise.resolve();
          await engine.use(hero.plugin);
        },
      }))();
    const New = actor("hero", "new");
    const engine = await boot();
    await engine.use(kitOf(actor("hero", "old")));

    const report = await hotReplacePlugin(engine, "kit", kitOf(New));

    expect(report).toEqual({ status: "applied", kind: "plugin", name: "kit", count: 1 });
    expect(spawned(New)).toBe("new");
    expectTwin(await twinOf(engine));
  });

  it("not adopted yet", async () => {
    const Old = actor("hero", "old");
    const New = actor("hero", "new");
    const engine = await boot();
    await engine.use(Old.plugin);

    const swap = hotReplaceActor(Old, New);
    const used = rejectionOf(engine.use(New.plugin));
    const twin = twinOf(engine);

    expect(await used).toBeUndefined();
    await swap;
    expect(spawned(New)).toBe("new");
    expectTwin(await twin);
  });

  it("nothing installed", async () => {
    const Old = actor("hero", "old");
    const New = actor("hero", "new");
    await hotReplaceActor(Old, New);
    const one = await boot();
    const two = await boot();

    await one.use(Old.plugin);
    await one.use(New.plugin);
    await two.use(New.plugin);
    await two.use(Old.plugin);

    expect(one.run(() => [spawned(Old), spawned(New)])).toEqual(["new", "new"]);
    expect(two.run(() => [spawned(New), spawned(Old)])).toEqual(["new", "new"]);
    expectTwin(await twinOf(two));
  });
});

describe.runIf(__GWEN_DEV__)("only the scene or the zone saved", () => {
  it("left scene", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "old"));
    const Other = sceneOf("Other", tags, actor("hero", "other"));
    const engine = await onMenu(Level, Other);
    const navigator = navigatorOf(engine);
    await navigator.replace("Level");
    await navigator.replace("Menu");

    await hotReplaceScene(Level, sceneOf("Level", tags, actor("hero", "new")));
    await navigator.replace("Level");

    expect(tags).toEqual(["old", "new"]);
    expectTwin(await rejectionOf(navigator.replace("Other")));
  });

  it("never built scene", async () => {
    const tags: unknown[] = [];
    const Shared = actor("hero", "old");
    const A = sceneOf("A", tags, Shared);
    const B = sceneOf("B", tags, Shared);
    const engine = await onMenu(A, B);
    const navigator = navigatorOf(engine);
    await navigator.replace("A");
    await navigator.replace("Menu");

    // The shared file is saved: both scene files run again.
    const Saved = actor("hero", "new");
    await hotReplaceScene(A, sceneOf("A", tags, Saved));
    await hotReplaceScene(B, sceneOf("B", tags, Saved));
    await navigator.replace("B");

    expect(tags).toEqual(["old", "new"]);
    expectTwin(await twinOf(engine));
  });

  it("zone save", async () => {
    const tags: unknown[] = [];
    const world = (tag: string) => {
      const Hero = actor("hero", tag);
      const Forest = defineZone("Forest", {
        area: AREA,
        setup: () => {
          const handle = useActor(Hero);
          tags.push(tagOf(Hero, () => handle.spawn()));
        },
      });
      return { Forest, World: defineScene("World", () => void useZones([Forest], AT_CENTRE)) };
    };
    const old = world("old");
    const engine = await onMenu(old.World);
    await navigatorOf(engine).replace("World");
    await frames(engine, 4);

    await hotReplaceScene(old.World, world("new").World);
    await frames(engine, 4);
    // The zone file alone.
    await hotReplaceZone(world("third").Forest);
    await frames(engine, 4);

    expect(tags).toEqual(["old", "new", "third"]);
    expectTwin(await twinOf(engine));
  });

  it("renamed twin", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "a"), actor("hero", "b"));
    const engine = await onMenu(Level);
    const navigator = navigatorOf(engine);
    expectTwin(await rejectionOf(navigator.replace("Level")));

    const Fixed = sceneOf("Level", tags, actor("a:hero", "a2"), actor("hero", "b2"));
    await hotReplaceScene(Level, Fixed);
    await navigator.replace("Menu");
    await navigator.replace("Level");

    expect(tags.slice(-2)).toEqual(["a2", "b2"]);
    expectTwin(await twinOf(engine));
  });

  it("unrelated save", async () => {
    const tags: unknown[] = [];
    const Level = sceneOf("Level", tags, actor("hero", "held"));
    const Other = sceneOf("Other", tags, actor("hero", "other"));
    const Unrelated = sceneOf("Unrelated", tags);
    const engine = await onMenu(Level, Other, Unrelated);
    const navigator = navigatorOf(engine);
    await navigator.replace("Level");
    await navigator.replace("Menu");

    await hotReplaceScene(Unrelated, sceneOf("Unrelated", tags));

    expectTwin(await rejectionOf(navigator.replace("Other")));
    expect(tags).toEqual(["held"]);
  });

  it("direct use holds", async () => {
    const tags: unknown[] = [];
    const Held = actor("hero", "held");
    const Level = sceneOf("Level", tags, Held);
    const Other = sceneOf("Other", tags, actor("hero", "other"));
    const engine = await boot();
    await engine.use(Held.plugin);
    await bootstrap.startScenes(engine, manifestOf(menu, Level, Other), "Menu");
    const navigator = navigatorOf(engine);
    expectTwin(await rejectionOf(navigator.replace("Other")));
    await navigator.replace("Level");
    await navigator.replace("Menu");

    await hotReplaceScene(Level, sceneOf("Level", tags, Held));

    expectTwin(await rejectionOf(navigator.replace("Other")));
    expect(tags).toEqual(["held"]);
  });
});
