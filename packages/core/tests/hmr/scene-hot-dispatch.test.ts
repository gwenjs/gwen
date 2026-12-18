/**
 * @file `hotReplaceScene` on an engine started with `startScenes`: the swap goes through the scene
 * runtime of that engine, the engines of the old body keep their path, and one call swaps both.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { useActor } from "../../src/actor/runtime/use-actor";
import * as bootstrap from "../../src/bootstrap.js";
import { unwrapEngine } from "../../src/engine/engine-local.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { onCleanup } from "../../src/cleanup-context";
import { hotReplaceScene } from "../../src/hmr-entry.js";
import { sceneRecordOf } from "../../src/hmr/scene-installs.js";
import { createEngine } from "../../src/node.js";
import { SceneEnginePlugin } from "../../src/scene/engine-plugin";
import { defineScene } from "../../src/scene/runtime/define-scene";
import type { SceneDefinition, SceneFactory } from "../../src/scene/runtime/define-scene";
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

const plainEngines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of plainEngines.splice(0)) await engine.stop();
  await stopEngines();
});

/** The engines of the dev runtime that hold scene `name`. A missing export fails here, on an assertion. */
function holding(name: string): unknown[] {
  expect("sceneEnginesHolding" in sceneHot).toBe(true);
  return sceneHot.sceneEnginesHolding(name).map((engine) => unwrapEngine(engine));
}

/** An engine of the old body: the scene plugin, and the scene installed by hand like the generated entry. */
async function plainEngine(scene: SceneFactory): Promise<GwenEngine> {
  const engine = await createEngine();
  plainEngines.push(engine);
  await engine.use(SceneEnginePlugin());
  const def: SceneDefinition = engine.run(() => scene({ register: () => {} }));
  bootstrap.registerSceneHandles(engine, def.name, def.handles);
  await engine.hooks.callHook("scene:enter", def.name);
  return engine;
}

/** The errors an engine reports from now on. */
function errorsOf(engine: GwenEngine): GwenErrorPayload[] {
  const seen: GwenErrorPayload[] = [];
  engine.errors.on((event) => void seen.push(event));
  return seen;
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

  it("one call swaps a startScenes engine and a plain engine", async () => {
    const log: string[] = [];
    const menu = (tag: string): SceneFactory =>
      defineScene("Menu", () => {
        onEnter((_params, info) => {
          log.push(`${tag}:${info?.fresh === true ? "fresh" : "woken"}`);
        });
      });
    const v1 = menu("v1");
    const plain = await plainEngine(v1);
    plain.createEntity();
    const runtime = await boot();
    await bootstrap.startScenes(runtime, manifestOf(v1), undefined);
    await navigatorOf(runtime).replace("Menu");
    log.length = 0;
    const v2 = menu("v2");

    const report = await hotReplaceScene(v1, v2);

    const engines = sceneRecordOf(v2)?.engines;
    expect({
      report,
      log,
      entities: plain.getStats().entityCount,
      plainMoved: engines?.has(plain),
      runtimeMoved: engines?.has(runtime),
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Menu", count: 2 },
      log: ["v2:fresh"],
      entities: 1,
      plainMoved: true,
      runtimeMoved: false,
    });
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

  it("a throwing next on a startScenes engine is reported and the plain engine is swapped", async () => {
    const log: string[] = [];
    const typo = new Error("typo in the scene");
    const menu = (broken: boolean): SceneFactory =>
      defineScene("Menu", () => {
        onEnter(() => {
          if (broken) throw typo;
          log.push("v1");
        });
      });
    const v1 = menu(false);
    const plain = await plainEngine(v1);
    const runtime = await boot();
    await bootstrap.startScenes(runtime, manifestOf(v1), undefined);
    await navigatorOf(runtime).replace("Menu");
    const reported = errorsOf(runtime);
    const v2 = menu(true);

    const report = await rejectionOf(hotReplaceScene(v1, v2));

    expect({
      report,
      reported: reported.map((event) => ({
        code: event.code,
        source: event.source,
        message: event.message,
        context: event.context,
      })),
      current: navigatorOf(runtime).current,
      plainMoved: sceneRecordOf(v2)?.engines.has(plain),
      runtimeMoved: sceneRecordOf(v2)?.engines.has(runtime),
      alive: runtime.state === "running" || runtime.state === "idle",
    }).toEqual({
      report: { status: "applied", kind: "scene", name: "Menu", count: 1 },
      reported: [
        {
          code: "CORE:PLUGIN_RUNTIME_ERROR",
          source: "Menu",
          message: "[Menu] setup threw: typo in the scene",
          context: { phase: "setup" },
        },
      ],
      current: null,
      plainMoved: true,
      runtimeMoved: false,
      alive: true,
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
