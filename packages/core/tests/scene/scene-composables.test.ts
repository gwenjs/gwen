/** @file `useScenes`, `useOwnerScene` and the frame hooks of a scene factory, on real engines. */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GwenSceneNavigator } from "@gwenjs/schema";

import * as bootstrap from "../../src/bootstrap.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import * as scene from "../../src/scene-entry.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component.js";
import {
  boot,
  frames,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

const lean: { stop(): Promise<void> }[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(lean.splice(0).map((engine) => engine.stop()));
  await stopEngines();
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** A macrotask: a request asked before it has started to run. */
const tick = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The code of the error `run` throws, or `null` when it throws none. */
function codeOf(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : String(error);
  }
  return null;
}

/** What `startScenes` rejects with when a factory calls `onUpdate`, with the flag `sceneNavigation` off. */
async function leanFactoryFailure(): Promise<unknown> {
  // The flag is read at load: reload the modules with it off.
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const leanBootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const leanScene = await import("../../src/scene-entry.js");
  const system = await import("../../src/system/index.js");
  const engine = await node.createEngine({ maxEntities: 16 });
  lean.push(engine);
  await engine.startExternal();
  const Lean = leanScene.defineScene("LeanFrame", () => {
    system.onUpdate(() => {});
  });
  return rejectionOf(
    leanBootstrap.startScenes(engine, (registry) => registry.register(Lean), "LeanFrame"),
  );
}

const TEN = [
  "back",
  "close",
  "current",
  "entries",
  "history",
  "kept",
  "push",
  "replace",
  "sleeping",
  "stack",
];

describe("useScenes", () => {
  it("useScenes in a factory has exactly the ten navigator keys", async () => {
    expect(Object.keys(scene)).toContain("useScenes");
    const engine = await boot();
    let keys: string[] = [];
    const Level = defineScene("Level", () => {
      keys = Object.keys(scene.useScenes()).sort();
    });

    await bootstrap.startScenes(engine, manifestOf(Level), "Level");

    expect(keys).toEqual(TEN);
  });

  it("two engines give two navigators", async () => {
    expect(Object.keys(scene)).toContain("useScenes");
    const first = await boot();
    const second = await boot();
    const seen: GwenSceneNavigator[] = [];
    const Level = defineScene("Level", () => {
      seen.push(scene.useScenes());
    });

    await bootstrap.startScenes(first, manifestOf(Level), "Level");
    await bootstrap.startScenes(second, manifestOf(Level), "Level");

    expect(seen).toHaveLength(2);
    expect([seen[0] === navigatorOf(first), seen[1] === navigatorOf(second)]).toEqual([true, true]);
    expect(seen[0]).not.toBe(seen[1]);
  });
});

describe("frame hooks of a scene factory", () => {
  it("onUpdate in a factory runs from the end of an async onEnter to onExit only", async () => {
    const engine = await boot();
    const inEnter = gate();
    const release = gate();
    const calls = { live: 0 };
    const late: { onEnter: unknown } = { onEnter: null };
    const Live = defineScene("Live", () => {
      onUpdate(() => {
        calls.live++;
      });
      onEnter(async () => {
        late.onEnter = codeOf(() => onUpdate(() => {}));
        inEnter.open();
        await release.promise;
      });
    });
    await bootstrap.startScenes(engine, manifestOf(...plainScenes("Idle", "Other"), Live), "Idle");
    const nav = navigatorOf(engine);

    const entering = rejectionOf(nav.replace("Live"));
    await Promise.race([inEnter.promise, entering]);
    await frames(engine, 3);
    const before = calls.live;
    release.open();
    expect(await entering).toMatchObject({ ok: true, scene: "Live" });
    await frames(engine, 3);
    const during = calls.live;
    await nav.replace("Other");
    await frames(engine, 3);

    expect({ before, during, after: calls.live, late }).toEqual({
      before: 0,
      during: 3,
      after: 3,
      late: { onEnter: "CORE:OUTSIDE_SYSTEM_CONTEXT" },
    });
    // The lean start (sceneNavigation off) builds no sink: a factory onUpdate still throws.
    expect(await leanFactoryFailure()).toMatchObject({ code: "CORE:OUTSIDE_SYSTEM_CONTEXT" });
  });
});

describe("useOwnerScene", () => {
  const Hp = stubValue("SceneComposablesHp");
  const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

  it("useOwnerScene names the scene in factory, system and actor, null outside", async () => {
    expect(Object.keys(scene)).toContain("useOwnerScene");
    const engine = await boot();
    const owners: Record<string, unknown> = {};
    const Probe = defineSystem("SceneComposablesProbe", () => {
      owners.system = scene.useOwnerScene();
    });
    const Thing = defineActor(Prefab, () => {
      owners.actor = scene.useOwnerScene();
    });
    await engine.use(Thing._plugin);
    const Level = defineScene("Level", () => {
      owners.factory = scene.useOwnerScene();
      const thing = useActor(Thing);
      useSystem(Probe());
      onEnter(() => {
        thing.spawn();
      });
    });
    owners.outside = scene.useOwnerScene();

    await bootstrap.startScenes(engine, manifestOf(Level), "Level");

    expect(owners).toEqual({ outside: null, factory: "Level", system: "Level", actor: "Level" });
  });

  it("two overlays read their own names", async () => {
    expect(Object.keys(scene)).toContain("useOwnerScene");
    const engine = await boot();
    const factory: Record<string, unknown> = {};
    const frame: Record<string, unknown> = {};
    const overlay = (name: string, kind: "modal" | "passthrough"): SceneFactory =>
      defineScene(
        name,
        () => {
          factory[name] = scene.useOwnerScene();
          onUpdate(() => {
            frame[name] = scene.useOwnerScene();
          });
        },
        { overlay: kind },
      );
    const Level = defineScene("Level", () => {});
    await bootstrap.startScenes(
      engine,
      manifestOf(Level, overlay("Hud", "passthrough"), overlay("Menu", "passthrough")),
      "Level",
    );
    const nav = navigatorOf(engine);
    await nav.push("Hud");
    await nav.push("Menu");

    await frames(engine, 2);

    expect({ stack: nav.stack, factory, frame }).toEqual({
      stack: ["Level", "Hud", "Menu"],
      factory: { Hud: "Hud", Menu: "Menu" },
      frame: { Hud: "Hud", Menu: "Menu" },
    });
  });
});

describe("frame hooks through sleep, wake and hot replace", () => {
  it("onUpdate sleeps under a pushed scene, runs once per frame after back", async () => {
    const engine = await boot();
    const calls = { level: 0 };
    // keepAlive: the instance sleeps under the push and wakes on back, so its hooks are hooked again.
    const Level = defineScene(
      "Level",
      () => {
        onUpdate(() => {
          calls.level++;
        });
        onExit(() => {});
      },
      { keepAlive: true },
    );
    const started = await rejectionOf(
      bootstrap.startScenes(engine, manifestOf(Level, ...plainScenes("Side")), "Level"),
    );
    expect(started).toBeUndefined();
    const nav = navigatorOf(engine);
    await frames(engine, 2);

    await nav.push("Side");
    const slept = calls.level;
    await frames(engine, 3);
    const asleep = calls.level - slept;
    await nav.back();
    const woke = calls.level;
    await frames(engine, 4);

    expect({ asleep, awake: calls.level - woke }).toEqual({ asleep: 0, awake: 4 });
  });

  it.runIf(__GWEN_DEV__)("a hot replaced scene runs its new onUpdate once per frame", async () => {
    const engine = await boot();
    const calls = { old: 0, next: 0 };
    const make = (tag: "old" | "next"): SceneFactory =>
      defineScene("Level", () => {
        onUpdate(() => {
          calls[tag]++;
        });
      });
    const started = await rejectionOf(
      bootstrap.startScenes(engine, manifestOf(make("old")), "Level"),
    );
    expect(started).toBeUndefined();
    await frames(engine, 2);
    expect("sceneRuntimeOf" in bootstrap).toBe(true);

    await bootstrap.sceneRuntimeOf(engine).hotReplace(make("next"));
    await tick();
    const old = calls.old;
    await frames(engine, 3);

    expect({ old: calls.old - old, next: calls.next }).toEqual({ old: 0, next: 3 });
  });
});
