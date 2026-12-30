/**
 * @file A hot swap links the old and the new definition of an actor, so the saved code takes over.
 * Real engines, dev only.
 */

import { afterEach, describe, expect, it } from "vitest";

import { defineActorPool } from "../src/actor/runtime/pool/define-actor-pool.js";
import { useActorPool } from "../src/actor/runtime/pool/use-actor-pool.js";
import { defineActor, onDestroy, onStart } from "../src/actor/runtime/define-actor.js";
import type { DefineActorOptions } from "../src/actor/runtime/define-actor.js";
import { useActor } from "../src/actor/runtime/use-actor.js";
import { onCleanup } from "../src/cleanup-context.js";
import * as bootstrap from "../src/bootstrap.js";
import { hotReplaceActor, hotReplaceScene } from "../src/hmr-entry.js";
import { defineScene } from "../src/scene/runtime/define-scene.js";
import type { SceneFactory } from "../src/scene/runtime/define-scene.js";
import { onEnter } from "../src/scene/runtime/scene-context.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./scene/support/scene-nav-harness.js";
import { actor, Prefab, spawned, tagOf } from "./support/actor-names.js";
import type { Tagged } from "./support/actor-names.js";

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

/** An actor whose `onStart` and `onDestroy` write `tag` to `log`. */
function logged(
  name: string,
  tag: string,
  log: string[],
  options?: DefineActorOptions<void, Tagged>,
) {
  const factory = (): Tagged => {
    onStart(() => void log.push(`start ${tag}`));
    onDestroy(() => void log.push(`destroy ${tag}`));
    return { tag };
  };
  return defineActor(name, Prefab, factory, options);
}

/** A live `Level` of a hero that depends on a bullet, one bullet alive, and the next pair. */
async function liveDependency(log: string[]) {
  const Bullet = logged("bullet", "1", log);
  const Hero = actor("hero", "hero-old", { deps: [Bullet] });
  const NextBullet = logged("bullet", "2", log);
  const NextHero = actor("hero", "hero-new", { deps: [NextBullet] });
  const Level = sceneOf("Level", [], Hero);
  const engine = await onMenu(Level);
  await navigatorOf(engine).replace("Level");
  engine.run(() => Bullet._plugin.spawn());
  return { Bullet, Hero, NextBullet, NextHero, Level };
}

/** `Level` and the overlay `Hud`, that each acquire one actor from one pool of `Hero`. */
function onOnePool(Hero: Actor, tags: unknown[], active: (() => number)[]) {
  const Pool = defineActorPool(Hero, { size: 4 });
  const scene = (name: string, overlay?: { readonly overlay: "passthrough" }) =>
    defineScene(
      name,
      () => {
        const pool = useActorPool(Pool);
        active.push(() => pool.stats().active);
        onEnter(() => void tags.push(tagOf(Hero, () => pool.acquire())));
      },
      overlay,
    );
  return [scene("Level"), scene("Hud", { overlay: "passthrough" })] as const;
}

/** A started engine with `Level` live under `Hud`. */
async function levelAndHud(Level: SceneFactory, Hud: SceneFactory) {
  const engine = await onMenu(Level, Hud);
  await navigatorOf(engine).replace("Level");
  await navigatorOf(engine).push("Hud");
  return engine;
}

describe.runIf(__GWEN_DEV__)("a swap that reaches a dependency or a shared pool", () => {
  it("a scene save keeps the newest dependency", async () => {
    const tags: unknown[] = [];
    const Bullet = actor("bullet", "b1");
    const Hero = actor("hero", "h1", { deps: [Bullet] });
    const NextBullet = actor("bullet", "b2");
    const NextHero = actor("hero", "h2", { deps: [NextBullet] });
    const Level = sceneOf("Level", tags, Hero);
    const engine = await onMenu(Level);
    await navigatorOf(engine).replace("Level");
    await hotReplaceActor(Hero, NextHero);
    await hotReplaceActor(NextBullet, actor("bullet", "b3"));

    await hotReplaceScene(Level, sceneOf("Level", tags, NextHero));

    expect(engine.run(() => spawned(Bullet))).toBe("b3");
  });

  it("a scene save respawns a live dependency once", async () => {
    const log: string[] = [];
    const { Level, NextHero } = await liveDependency(log);

    await hotReplaceScene(Level, sceneOf("Level", [], NextHero));

    expect(log).toEqual(["start 1", "destroy 1", "start 2"]);
  });

  it("two actor swaps of one file respawn a live dependency once", async () => {
    const log: string[] = [];
    const { Bullet, Hero, NextBullet, NextHero } = await liveDependency(log);

    await hotReplaceActor(Hero, NextHero);
    expect(log).toEqual(["start 1", "destroy 1", "start 2"]);
    const report = await hotReplaceActor(Bullet, NextBullet);

    expect(report).toEqual({ status: "applied", kind: "actor", name: "bullet", count: 1 });
    expect(log).toEqual(["start 1", "destroy 1", "start 2"]);
  });

  it("an actor call after a parent swap counts the instances spawned since", async () => {
    const log: string[] = [];
    const Bullet = logged("bullet", "1", log);
    const Hero = actor("hero", "h1", { deps: [Bullet] });
    const NextBullet = logged("bullet", "2", log);
    const engine = await boot();
    await engine.use(Hero.plugin);
    await engine.use(Bullet.plugin);
    await hotReplaceActor(Hero, actor("hero", "h2", { deps: [NextBullet] }));
    engine.run(() => [Bullet._plugin.spawn(), Bullet._plugin.spawn()]);

    const report = await hotReplaceActor(Bullet, NextBullet);

    expect(report).toEqual({ status: "applied", kind: "actor", name: "bullet", count: 2 });
    expect(log).toEqual(["start 2", "start 2"]);
  });

  it("an actor call after a parent swap reports the instances that failed", async () => {
    const log: string[] = [];
    const Bullet = logged("bullet", "1", log);
    const Hero = actor("hero", "h1", { deps: [Bullet] });
    let thrown = false;
    const Flaky = defineActor("bullet", Prefab, (): Tagged => {
      if (!thrown) {
        thrown = true;
        throw new Error("flaky");
      }
      return { tag: "flaky" };
    });
    const engine = await boot();
    await engine.use(Hero.plugin);
    await engine.use(Bullet.plugin);
    engine.run(() => [Bullet._plugin.spawn(), Bullet._plugin.spawn()]);
    const parent = await hotReplaceActor(Hero, actor("hero", "h2", { deps: [Flaky] }));
    expect(parent).toEqual({ status: "applied", kind: "actor", name: "hero", count: 0, failed: 1 });

    const report = await hotReplaceActor(Bullet, Flaky);

    const seen = { status: "applied", kind: "actor", name: "bullet" };
    expect(report).toEqual({ ...seen, count: 1, failed: 1 });
    // A new save respawns both.
    const saved = await hotReplaceActor(Flaky, logged("bullet", "3", log));
    expect(saved).toEqual({ ...seen, count: 2 });
  });

  it("a dependency that fails to respawn is counted", async () => {
    const Bullet = actor("bullet", "b1");
    const Hero = actor("hero", "h1", { deps: [Bullet] });
    const Broken = defineActor("bullet", Prefab, (): Tagged => {
      throw new Error("broken");
    });
    const NextHero = actor("hero", "h2", { deps: [Broken] });
    const engine = await boot();
    await engine.use(Hero.plugin);
    await engine.use(Bullet.plugin);
    engine.run(() => Bullet._plugin.spawn());

    const report = await hotReplaceActor(Hero, NextHero);

    expect(report).toEqual({ status: "applied", kind: "actor", name: "hero", count: 0, failed: 1 });
  });

  it("a dependency on a stopping engine asks for a reload", async () => {
    const Bullet = actor("bullet", "b1");
    const Hero = actor("hero", "h1", { deps: [Bullet] });
    const NextHero = actor("hero", "h2", { deps: [actor("bullet", "b2")] });
    const one = await boot();
    const two = await boot();
    await one.use(Hero.plugin);
    await two.use(Bullet.plugin);

    const stopping = two.stop();
    const report = await hotReplaceActor(Hero, NextHero);
    await stopping;

    expect(report).toEqual({
      status: "reload",
      kind: "actor",
      name: "bullet",
      reason: "engine-not-running",
    });
  });

  it("an actor that spawns itself is swapped", async () => {
    // `_deps` as the Vite transform writes it for `useActor(Splitter)` inside `Splitter`.
    const Splitter = actor("splitter", "old");
    Splitter._plugin._deps = [Splitter._plugin];
    const Next = actor("splitter", "new");
    Next._plugin._deps = [Next._plugin];
    await hotReplaceActor(Splitter, Next);
    const engine = await boot();
    await engine.use(Splitter.plugin);

    expect(engine.run(() => spawned(Splitter))).toBe("new");
  });

  it("two live scenes share a redefined pool", async () => {
    const tags: unknown[] = [];
    const active: (() => number)[] = [];
    const [Level, Hud] = onOnePool(actor("hero", "old"), tags, active);
    const Saved = actor("hero", "new");
    const [NextLevel, NextHud] = onOnePool(Saved, tags, active);
    const engine = await levelAndHud(Level, Hud);

    await hotReplaceScene(Level, NextLevel);
    await hotReplaceScene(Hud, NextHud);

    expect(tags).toEqual(["old", "old", "new", "new"]);
    expect(active.at(-1)?.()).toBe(2);
    // The actors of the old pool went with it: none is left without a pool.
    expect(engine.run(() => Saved._instances.size)).toBe(2);
  });

  it("an old pooled actor whose cleanup throws does not stop the swap", async () => {
    const tags: unknown[] = [];
    // The saved code: the live actors of the old pool are respawned with it, then destroyed.
    const Stuck = defineActor("hero", Prefab, (): Tagged => {
      onCleanup(() => {
        throw new Error("stuck");
      });
      return { tag: "new" };
    });
    const [Level, Hud] = onOnePool(actor("hero", "old"), tags, []);
    const [NextLevel] = onOnePool(Stuck, tags, []);
    await levelAndHud(Level, Hud);

    const report = await hotReplaceScene(Level, NextLevel);

    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(tags).toEqual(["old", "old", "new"]);
  });
});
