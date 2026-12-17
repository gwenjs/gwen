/**
 * @file Scene ownership: a scope born under a scene reads that scene as `owner`, on an engine
 * given to `startScenes` only. Every test goes through the public scene and actor APIs.
 */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { onCleanup } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { SceneEnginePlugin } from "../../src/scene/engine-plugin.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import type { ActorHandle } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import {
  defineScene,
  defineSceneRouter,
  onEnter,
  useSceneRouter,
  useSystem,
} from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import { navigatorOf } from "./support/scene-nav-harness.js";

const engines: GwenEngine[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  let failure: { error: unknown } | undefined;
  for (const engine of engines.splice(0)) {
    try {
      await engine.stop();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
});

/** A manifest that registers each given scene. */
function manifestOf(
  ...scenes: SceneFactory[]
): (registry: { register(s: SceneFactory): void }) => void {
  return (registry) => {
    for (const scene of scenes) registry.register(scene);
  };
}

/** The scope a test kept. A test that kept none fails here, not on a later read of null. */
function kept(scope: IGwenScope | null | undefined, what: string): IGwenScope {
  if (scope === null || scope === undefined) throw new Error(`${what}: no scope was kept`);
  return scope;
}

const Hp = stubValue("SceneOwnershipHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

/** An actor that keeps its own scope, in spawn order. */
function keepingActor(born: IGwenScope[]) {
  return defineActor(Prefab, () => {
    born.push(kept(getCurrentScope(), "actor factory"));
  });
}

describe("scene ownership", () => {
  it("a factory actor and a system scope read the scene scope as owner", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    let sceneScope: IGwenScope | null = null;
    let systemScope: IGwenScope | null = null;
    const Probe = defineSystem("OwnershipProbe", () => {
      systemScope = getCurrentScope();
    });
    const Level = defineScene("Level", () => {
      sceneScope = getCurrentScope();
      useSystem(Probe());
      useActor(Thing).spawn();
    });

    await startScenes(engine, manifestOf(Level), "Level");

    const scene = kept(sceneScope, "scene factory");
    const system = kept(systemScope, "system setup");
    const actor = kept(born[0], "factory actor");
    expect([actor.owner === scene, system.owner === scene]).toEqual([true, true]);
    expect([actor.scene, system.scene]).toEqual(["Level", "Level"]);
  });

  it("an actor spawned inside onUpdate reads the scene scope as owner", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    let sceneScope: IGwenScope | null = null;
    let things: ActorHandle<void, void> | undefined;
    const Spawner = defineSystem("OwnershipSpawner", () => {
      let done = false;
      onUpdate(() => {
        if (done) return;
        done = true;
        things?.spawn();
      });
    });
    const Level = defineScene("Level", () => {
      sceneScope = getCurrentScope();
      things = useActor(Thing);
      useSystem(Spawner());
    });
    await engine.startExternal();
    await startScenes(engine, manifestOf(Level), "Level");

    await engine.advance(1 / 60);

    const scene = kept(sceneScope, "scene factory");
    const actor = kept(born[0], "actor spawned in onUpdate");
    expect([actor.owner === scene, actor.scene]).toEqual([true, "Level"]);
  });

  it("the scene scope has no owner while its factory actor reads it as owner", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    let sceneScope: IGwenScope | null = null;
    const Level = defineScene("Level", () => {
      sceneScope = getCurrentScope();
      useActor(Thing).spawn();
    });

    await startScenes(engine, manifestOf(Level), "Level");

    const scene = kept(sceneScope, "scene factory");
    const actor = kept(born[0], "factory actor");
    expect([scene.owner, scene.scene, actor.owner === scene]).toEqual([null, "Level", true]);
  });

  it("an engine on the router path reads owner null after another engine started scenes", async () => {
    const first = await boot();
    const second = await boot();
    await second.use(SceneEnginePlugin());
    const born: IGwenScope[] = [];
    const scenes: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await first.use(Thing._plugin);
    await second.use(Thing._plugin);
    const Level = defineScene("Level", () => {
      scenes.push(kept(getCurrentScope(), "scene factory"));
      useActor(Thing).spawn();
    });
    const Menu = defineScene("OwnershipMenu", () => {});
    const Router = defineSceneRouter({
      initial: "menu",
      routes: {
        menu: { scene: Menu, on: { PLAY: "level" } },
        level: { scene: Level, on: {} },
      },
    });

    await startScenes(first, manifestOf(Level), "Level");
    await second.run(async () => {
      await useSceneRouter(Router).send("PLAY");
    });

    const onFirst = kept(born[0], "actor of the first engine");
    const onSecond = kept(born[1], "actor of the second engine");
    expect([onFirst.owner === scenes[0], onSecond.owner, onSecond.scene]).toEqual([
      true,
      null,
      null,
    ]);
  });

  it("after a replace a frame actor reads the new scene as owner", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    let nextScope: IGwenScope | null = null;
    let things: ActorHandle<void, void> | undefined;
    const Spawner = defineSystem("OwnershipReplaceSpawner", () => {
      let done = false;
      onUpdate(() => {
        if (done) return;
        done = true;
        things?.spawn();
      });
    });
    const First = defineScene("OwnershipFirst", () => {});
    const Next = defineScene("OwnershipNext", () => {
      nextScope = getCurrentScope();
      things = useActor(Thing);
      useSystem(Spawner());
    });
    await engine.startExternal();
    await startScenes(engine, manifestOf(First, Next), "OwnershipFirst");

    await navigatorOf(engine).replace("OwnershipNext");
    await engine.advance(1 / 60);

    const scene = kept(nextScope, "next scene factory");
    const actor = kept(born[0], "actor spawned in onUpdate");
    expect([actor.owner === scene, actor.scene]).toEqual([true, "OwnershipNext"]);
  });

  it("two scenes on one engine replace: the frame actor reads the second", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const scenes: IGwenScope[] = [];
    let leftCleanups = 0;
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    const loose = engine.run(() => useActor(Thing));
    const Left = defineScene("OwnershipLeft", () => {
      scenes.push(kept(getCurrentScope(), "left factory"));
      useActor(Thing).spawn();
      onCleanup(() => {
        leftCleanups++;
      });
    });
    const Right = defineScene("OwnershipRight", () => {
      scenes.push(kept(getCurrentScope(), "right factory"));
      useActor(Thing).spawn();
    });
    let inFrame: IGwenScope | null | undefined;
    engine.hooks.hook("engine:update", () => {
      inFrame = getCurrentScope();
      loose.spawn();
    });
    await engine.startExternal();

    await startScenes(engine, manifestOf(Left, Right), "OwnershipLeft");
    await startScenes(engine, manifestOf(Left, Right), "OwnershipRight");
    await engine.advance(1 / 60);

    const [left, right] = [kept(scenes[0], "left"), kept(scenes[1], "right")];
    const frameActor = kept(born[2], "frame actor");
    expect([
      leftCleanups,
      kept(born[0], "left actor").owner === left,
      kept(born[1], "right actor").owner === right,
      inFrame === right,
      frameActor.owner === right,
    ]).toEqual([1, true, true, true, true]);
  });

  it("a rejected onEnter leaves no stale frame scope", async () => {
    const withLevel = await boot();
    const alone = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await withLevel.use(Thing._plugin);
    await alone.use(Thing._plugin);
    let levelScope: IGwenScope | null = null;
    let badScope: IGwenScope | null = null;
    const Level = defineScene("Level", () => {
      levelScope = getCurrentScope();
    });
    const Bad = defineScene("OwnershipBad", () => {
      badScope = getCurrentScope();
      onEnter(() => {
        throw new Error("onEnter rejects");
      });
    });
    const frame = (engine: GwenEngine): { current: () => IGwenScope | null } => {
      const loose = engine.run(() => useActor(Thing));
      let current: IGwenScope | null = null;
      engine.hooks.hook("engine:update", () => {
        current = getCurrentScope();
        loose.spawn();
      });
      return { current: () => current };
    };
    const levelFrame = frame(withLevel);
    const aloneFrame = frame(alone);
    await withLevel.startExternal();
    await alone.startExternal();

    await startScenes(withLevel, manifestOf(Level), "Level");
    await startScenes(withLevel, manifestOf(Bad), "OwnershipBad").catch(() => {});
    await startScenes(alone, manifestOf(Bad), "OwnershipBad").catch(() => {});
    await withLevel.advance(1 / 60);
    await alone.advance(1 / 60);

    const level = kept(levelScope, "level factory");
    const bad = kept(badScope, "bad factory");
    expect([
      kept(born[0], "frame actor with Level").owner === level,
      levelFrame.current() === level,
      levelFrame.current() === bad,
      kept(born[1], "frame actor alone").owner,
      aloneFrame.current(),
    ]).toEqual([true, true, false, null, null]);
  });

  it("an actor spawned outside any frame reads owner null while one scene is awake", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await engine.use(Thing._plugin);
    const loose = engine.run(() => useActor(Thing));
    let sceneScope: IGwenScope | null = null;
    const Level = defineScene("Level", () => {
      sceneScope = getCurrentScope();
      useActor(Thing).spawn();
    });
    await startScenes(engine, manifestOf(Level), "Level");

    loose.spawn();

    const scene = kept(sceneScope, "scene factory");
    expect([
      kept(born[0], "factory actor").owner === scene,
      kept(born[1], "actor spawned between frames").owner,
      getCurrentScope(),
    ]).toEqual([true, null, null]);
  });

  it("a scope born on engine B inside a frame of engine A does not read A's scene", async () => {
    const first = await boot();
    const second = await boot();
    const born: IGwenScope[] = [];
    const scenes: IGwenScope[] = [];
    const Thing = keepingActor(born);
    await first.use(Thing._plugin);
    await second.use(Thing._plugin);
    const onFirst = first.run(() => useActor(Thing));
    const onSecond = second.run(() => useActor(Thing));
    const Level = defineScene("Level", () => {
      scenes.push(kept(getCurrentScope(), "scene factory"));
    });
    first.hooks.hook("engine:update", () => {
      onFirst.spawn();
      second.run(() => onSecond.spawn());
    });
    await first.startExternal();
    await startScenes(first, manifestOf(Level), "Level");
    await startScenes(second, manifestOf(Level), "Level");

    await first.advance(1 / 60);

    expect([
      kept(born[0], "frame actor of the first engine").owner === scenes[0],
      kept(born[1], "actor of the second engine").owner,
    ]).toEqual([true, null]);
  });

  it("frames of two engines that overlap leave no scene scope current", async () => {
    const first = await boot();
    const second = await boot();
    const born: IGwenScope[] = [];
    const scenes: IGwenScope[] = [];
    const Thing = keepingActor(born);
    const Level = defineScene("Level", () => {
      scenes.push(kept(getCurrentScope(), "scene factory"));
    });
    let probe = false;
    for (const engine of [first, second]) {
      await engine.use(Thing._plugin);
      const handle = engine.run(() => useActor(Thing));
      engine.hooks.hook("engine:update", async () => {
        await Promise.resolve();
        await Promise.resolve();
        if (probe && engine === first) handle.spawn();
      });
      await engine.startExternal();
      await startScenes(engine, manifestOf(Level), "Level");
    }

    await Promise.all([first.advance(1 / 60), second.advance(1 / 60)]);
    const afterOverlap = getCurrentScope();
    probe = true;
    await first.advance(1 / 60);

    expect([afterOverlap, kept(born[0], "probe actor").owner === scenes[0]]).toEqual([null, true]);
  });
});
