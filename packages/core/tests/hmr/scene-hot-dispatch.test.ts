/**
 * @file `hotReplaceScene` on an engine started with `startScenes`: the swap goes through the scene
 * runtime of that engine, the engines of the old body keep their path, and one call swaps both.
 */

import { afterEach, describe, expect, it } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { useActor } from "../../src/actor/runtime/use-actor";
import * as bootstrap from "../../src/bootstrap.js";
import { unwrapEngine } from "../../src/engine/engine-local.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { onCleanup } from "../../src/cleanup-context";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";
import { defineScene } from "../../src/scene/runtime/define-scene";
import type { SceneFactory } from "../../src/scene/runtime/define-scene";
import { onEnter, onExit } from "../../src/scene/runtime/scene-context";
import * as sceneHot from "../../src/scene/runtime/scene-hot.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";

const handEngines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of handEngines.splice(0)) await engine.stop();
  await stopEngines();
});

/** The engines of the dev runtime that hold scene `name`. A missing export fails here, on an assertion. */
function holding(name: string): unknown[] {
  expect("sceneEnginesHolding" in sceneHot).toBe(true);
  return sceneHot.sceneEnginesHolding(name).map((engine) => unwrapEngine(engine));
}

/** An engine that ran `scene` by hand, without `startScenes`. */
async function handEngine(scene: SceneFactory): Promise<GwenEngine> {
  const engine = await createEngine();
  handEngines.push(engine);
  engine.run(() => scene({ register: () => {} }));
  return engine;
}

describe.runIf(__GWEN_DEV__)("hotReplaceScene on a startScenes engine", () => {
  it("re-entry then hot replace of a scene with useActor warns no duplicate use", async () => {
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
    const Hp = stubValue("DispatchHp");
    const Thing = defineActor(definePrefab([{ def: Hp, defaults: { value: 1 } }]), () => {});
    await engine.use(Thing._plugin);
    const enters: string[] = [];
    const level = (tag: string): SceneFactory =>
      defineScene("Level", () => {
        useActor(Thing);
        onEnter((_params, info) => {
          enters.push(`${tag}:${info?.fresh === true ? "fresh" : "woken"}`);
        });
      });
    const v1 = level("v1");
    await bootstrap.startScenes(engine, manifestOf(v1), undefined);
    const navigator = navigatorOf(engine);
    await navigator.replace("Level");
    await navigator.replace("Level");
    warns.length = 0;

    const report = await hotReplaceScene(v1, level("v2"));

    expect({
      report,
      enters,
      duplicates: warns.filter((text) => text.includes("duplicate use() ignored")),
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Level", count: 1 },
      enters: ["v1:fresh", "v1:fresh", "v2:fresh"],
      duplicates: [],
    });
  });

  it("count is 1 per engine whatever the instances, 0 for a scene not live", async () => {
    const engine = await boot();
    const town = (): SceneFactory => defineScene("Town", () => {}, { keepAlive: true });
    const spare = (): SceneFactory => defineScene("Spare", () => {});
    const t1 = town();
    const s1 = spare();
    await bootstrap.startScenes(
      engine,
      manifestOf(
        t1,
        s1,
        defineScene("House", () => {}),
      ),
      "Town",
    );
    const navigator = navigatorOf(engine);
    await navigator.push("House");
    await navigator.push("Town");
    const instances = { asleep: navigator.kept, current: navigator.current };

    const twoInstances = await hotReplaceScene(t1, town());
    const notLive = await hotReplaceScene(s1, spare());

    expect({ instances, twoInstances, notLive }).toEqual({
      instances: { asleep: 1, current: "Town" },
      twoInstances: { status: "applied", kind: "scene", name: "Town", count: 1 },
      notLive: { status: "applied", kind: "scene", name: "Spare", count: 0 },
    });
  });

  it("a renamed scene reloads and a startScenes instance is not rebuilt", async () => {
    const engine = await boot();
    const log: string[] = [];
    const prev = defineScene("Level", () => {
      onEnter(() => {
        log.push("enter");
      });
      onExit(() => {
        log.push("exit");
      });
    });
    await bootstrap.startScenes(engine, manifestOf(prev), undefined);
    await navigatorOf(engine).replace("Level");
    const held = holding("Level");

    const report = await hotReplaceScene(
      prev,
      defineScene("Renamed", () => {}),
    );

    expect({ held, report, log }).toEqual({
      held: [unwrapEngine(engine)],
      report: {
        status: "reload",
        kind: "scene",
        name: "Level",
        reason: "scene-set-changed",
        detail: "Renamed",
      },
      log: ["enter"],
    });
  });

  it("the old instance is left and destroyed before the new one is made", async () => {
    const engine = await boot();
    const log: string[] = [];
    const level = (tag: string): SceneFactory =>
      defineScene("Level", () => {
        log.push(`${tag}:factory`);
        onCleanup(() => {
          log.push(`${tag}:destroy`);
        });
        onEnter(() => {
          log.push(`${tag}:enter`);
        });
        onExit(() => {
          log.push(`${tag}:exit`);
        });
      });
    const v1 = level("v1");
    await bootstrap.startScenes(engine, manifestOf(v1), undefined);
    await navigatorOf(engine).replace("Level");
    log.length = 0;

    await hotReplaceScene(v1, level("v2"));

    expect(log).toEqual(["v1:exit", "v1:destroy", "v2:factory", "v2:enter"]);
  });

  it("two startScenes engines are both swapped", async () => {
    const log: string[] = [];
    const level = (tag: string): SceneFactory =>
      defineScene("Level", () => {
        onEnter((_params, info) => {
          log.push(`${tag}:${info?.fresh === true ? "fresh" : "woken"}`);
        });
      });
    const v1 = level("v1");
    const first = await boot();
    const second = await boot();
    await bootstrap.startScenes(first, manifestOf(v1), undefined);
    await bootstrap.startScenes(second, manifestOf(v1), undefined);
    await navigatorOf(first).replace("Level");
    await navigatorOf(second).replace("Level");
    log.length = 0;

    const report = await hotReplaceScene(v1, level("v2"));

    expect({
      report,
      log,
      current: [navigatorOf(first).current, navigatorOf(second).current],
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Level", count: 2 },
      log: ["v2:fresh", "v2:fresh"],
      current: ["Level", "Level"],
    });
  });

  it("a scene run by hand on an engine without startScenes is not swapped", async () => {
    const log: string[] = [];
    const menu = (tag: string): SceneFactory =>
      defineScene("Menu", () => {
        log.push(`${tag}:factory`);
        onEnter(() => {
          log.push(`${tag}:enter`);
        });
      });
    const v1 = menu("v1");
    await handEngine(v1);
    log.length = 0;

    const report = await hotReplaceScene(v1, menu("v2"));

    expect({ report, log }).toEqual({
      report: { status: "applied", kind: "scene", name: "Menu", count: 0 },
      log: [],
    });
  });
});

describe.runIf(!__GWEN_DEV__)("hotReplaceScene in a production build", () => {
  it("prod build swaps nothing and holds no engine", async () => {
    const engine = await boot();
    const v1 = defineScene("Level", () => {});
    await bootstrap.startScenes(engine, manifestOf(v1), undefined);
    await navigatorOf(engine).replace("Level");
    const next = defineScene("Level", () => {});

    const resolved = await bootstrap.sceneRuntimeOf(engine).hotReplace(next);
    const report = await hotReplaceScene(v1, next);

    expect({ held: holding("Level"), resolved, report }).toEqual({
      held: [],
      resolved: 0,
      report: { status: "applied", kind: "scene", name: "Level", count: 0 },
    });
  });
});
