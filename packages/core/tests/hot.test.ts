/**
 * @file A hot swap links the old and the new definition of an actor, so the saved code takes over.
 * Real engines, dev only.
 */

import { afterEach, describe, expect, it } from "vitest";

import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import { useActor } from "../src/actor/runtime/use-actor.js";
import * as bootstrap from "../src/bootstrap.js";
import { hotReplaceActor, hotReplaceScene } from "../src/hmr-entry.js";
import { defineScene } from "../src/scene/runtime/define-scene.js";
import type { SceneFactory } from "../src/scene/runtime/define-scene.js";
import { onEnter } from "../src/scene/runtime/scene-context.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./scene/support/scene-nav-harness.js";
import { actor, spawned, tagOf } from "./support/actor-names.js";

afterEach(stopEngines);

type Actor = ReturnType<typeof actor>;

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

describe.runIf(__GWEN_DEV__)("new code under a held actor name", () => {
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
  });

  it("parent swapped with nothing installed", async () => {
    const tags: unknown[] = [];
    const Bullet = actor("bullet", "bullet-old");
    const Hero = actor("hero", "hero-old", { deps: [Bullet] });
    const NextBullet = actor("bullet", "bullet-new");
    const NextHero = actor("hero", "hero-new", { deps: [NextBullet] });
    await hotReplaceActor(Hero, NextHero);
    // The scene file still imports the old `Bullet`: its file was not run again.
    const engine = await onMenu(sceneOf("Level", tags, NextHero, Bullet));
    await navigatorOf(engine).replace("Level");
    expect(tags).toEqual(["hero-new", "bullet-new"]);
  });
});
