/**
 * @file Scene instances: every test goes through `startScenes` on a real engine.
 */

import { afterEach, describe, expect, it } from "vitest";

import type { GwenErrorPayload } from "@gwenjs/schema";
import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import { defineActor, definePrefab, onDestroy, useActor } from "../../src/actor/index.js";
import type { ActorHandle } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";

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

/** Collect what the error bus of `engine` publishes. */
function collectErrors(engine: GwenEngine): GwenErrorPayload[] {
  const seen: GwenErrorPayload[] = [];
  engine.errors.on((event) => {
    seen.push(event);
  });
  return seen;
}

/** The part of a report that names the failing scene hook. */
function describeReport(event: GwenErrorPayload): [string, string | undefined, unknown] {
  return [event.code, event.source, event.context?.hook];
}

const Hp = stubValue("SceneInstancesHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

describe("scene instances", () => {
  it("two engines run the factory once each and leave once each", async () => {
    const first = await boot();
    const second = await boot();
    const log: string[] = [];
    const scene = defineScene("InstTwo", () => {
      log.push("factory");
      onEnter(() => {
        log.push("enter");
      });
      onExit(() => {
        log.push("exit");
      });
    });
    const manifest = manifestOf(scene);

    await startScenes(first, manifest, "InstTwo");
    await startScenes(second, manifest, "InstTwo");
    const started = [...log];
    await first.stop();
    const afterFirst = [...log];
    await second.stop();

    expect({ started, afterFirst, final: log }).toEqual({
      started: ["factory", "enter", "factory", "enter"],
      afterFirst: ["factory", "enter", "factory", "enter", "exit"],
      final: ["factory", "enter", "factory", "enter", "exit", "exit"],
    });
  });

  it("onExit reads its actor alive, stop destroys it once", async () => {
    const engine = await boot();
    const Thing = defineActor(Prefab, () => {
      onDestroy(() => {
        destroyed++;
      });
    });
    await engine.use(Thing._plugin);
    let destroyed = 0;
    let handle: ActorHandle<void, void> | undefined;
    let aliveInExit = -1;
    let destroyedInExit = -1;
    const scene = defineScene("InstActor", () => {
      const things = useActor(Thing);
      handle = things;
      onEnter(() => {
        things.spawn();
      });
      onExit(() => {
        aliveInExit = things.count();
        destroyedInExit = destroyed;
      });
    });

    await startScenes(engine, manifestOf(scene), "InstActor");
    await engine.stop();

    expect({ handle: handle !== undefined, aliveInExit, destroyedInExit, destroyed }).toEqual({
      handle: true,
      aliveInExit: 1,
      destroyedInExit: 0,
      destroyed: 1,
    });
  });

  it("a system gets no onUpdate while onEnter is pending, then 3 after", async () => {
    const engine = await boot();
    let updates = 0;
    const Counter = defineSystem("InstCounter", () => {
      onUpdate(() => {
        updates++;
      });
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const scene = defineScene("InstSystem", () => {
      useSystem(Counter());
      onEnter(async () => {
        await gate;
      });
    });
    await engine.startExternal();

    const starting = startScenes(engine, manifestOf(scene), "InstSystem");
    for (let i = 0; i < 3; i++) await engine.advance(1 / 60);
    const whilePending = updates;
    release();
    await starting;
    for (let i = 0; i < 3; i++) await engine.advance(1 / 60);

    expect({ whilePending, afterEnter: updates >= 3 }).toEqual({
      whilePending: 0,
      afterEnter: true,
    });
  });

  it("two onExit run in order before the cleanup, a second stop runs nothing", async () => {
    const engine = await boot();
    const log: string[] = [];
    const scene = defineScene("InstOrder", () => {
      onCleanup(() => {
        log.push("cleanup");
      });
      onExit(async () => {
        await Promise.resolve();
        log.push("exit-1");
      });
      onExit(() => {
        log.push("exit-2");
      });
    });
    await startScenes(engine, manifestOf(scene), "InstOrder");

    await engine.stop();
    const afterStop = [...log];
    await engine.stop();

    expect({ afterStop, final: log }).toEqual({
      afterStop: ["exit-1", "exit-2", "cleanup"],
      final: ["exit-1", "exit-2", "cleanup"],
    });
  });

  it("a rejecting onEnter destroys the instance, emits scene:error once and reports it", async () => {
    const engine = await boot();
    const reports = collectErrors(engine);
    const sceneErrors: unknown[] = [];
    engine.hooks.hook("scene:error", (payload) => {
      sceneErrors.push(payload);
    });
    const failure = new Error("enter failed");
    let cleanups = 0;
    let exits = 0;
    const scene = defineScene("InstReject", () => {
      onCleanup(() => {
        cleanups++;
      });
      onExit(() => {
        exits++;
      });
      onEnter(async () => {
        await Promise.resolve();
        throw failure;
      });
    });

    const outcome = await startScenes(engine, manifestOf(scene), "InstReject").then(
      () => ({ rejected: false as const }),
      (error: unknown) => ({ rejected: true as const, error }),
    );
    const beforeStop = {
      cleanups,
      sceneErrors: [...sceneErrors],
      reports: reports.map(describeReport),
    };
    await engine.stop();

    expect({ outcome, beforeStop, afterStop: { cleanups, exits } }).toEqual({
      outcome: { rejected: true, error: failure },
      beforeStop: {
        cleanups: 1,
        sceneErrors: [{ scene: "InstReject", error: failure }],
        reports: [[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, "scene:InstReject", "scene:enter"]],
      },
      afterStop: { cleanups: 1, exits: 0 },
    });
  });

  it("a throwing onExit at stop is reported and the scope is still disposed", async () => {
    const engine = await boot();
    const reports = collectErrors(engine);
    let cleanups = 0;
    const scene = defineScene("InstThrow", () => {
      onCleanup(() => {
        cleanups++;
      });
      onExit(() => {
        throw new Error("exit failed");
      });
    });
    await startScenes(engine, manifestOf(scene), "InstThrow");

    await engine.stop();

    expect({ reports: reports.map(describeReport), cleanups }).toEqual({
      reports: [[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, "scene:InstThrow", "scene:leave"]],
      cleanups: 1,
    });
  });

  it("a plugin installed before the scene survives a rejecting onEnter", async () => {
    const engine = await boot();
    let teardowns = 0;
    await engine.use({
      name: "InstShared",
      setup() {},
      teardown() {
        teardowns++;
      },
    });
    let cleanups = 0;
    const scene = defineScene("InstSharedScene", () => {
      onCleanup(() => {
        cleanups++;
      });
      useSystem({ name: "InstShared", setup() {} });
      onEnter(() => {
        throw new Error("enter failed");
      });
    });

    await startScenes(engine, manifestOf(scene), "InstSharedScene").catch(() => {});

    expect({
      installed: engine.getStats().plugins.includes("InstShared"),
      teardowns,
      cleanups,
    }).toEqual({ installed: true, teardowns: 0, cleanups: 1 });
  });
});
