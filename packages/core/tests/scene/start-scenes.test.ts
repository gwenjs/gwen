import { afterEach, describe, expect, it } from "vitest";

import { getCurrentScope } from "@gwenjs/kit";
import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";

const engines: GwenEngine[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine();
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

describe("startScenes", () => {
  it("startScenes builds main once in a scene scope, onEnter gets from null and fresh true", async () => {
    const engine = await boot();
    const log: unknown[] = [];
    const scene = defineScene("StartMain", () => {
      log.push(["factory", getCurrentScope()?.meta.type]);
      onEnter((params, info) => {
        log.push(["enter", params, info]);
      });
    });

    const result = await startScenes(engine, manifestOf(scene), "StartMain");

    expect({ result, log }).toEqual({
      result: undefined,
      log: [
        ["factory", "scene"],
        ["enter", undefined, { from: null, fresh: true }],
      ],
    });
  });

  it("two engines run the factory twice, stop disposes one scope", async () => {
    const first = await boot();
    const second = await boot();
    const owners: unknown[] = [];
    let cleanups = 0;
    const scene = defineScene("StartTwice", () => {
      owners.push(getCurrentScope()?.engine);
      onCleanup(() => {
        cleanups++;
      });
    });
    const manifest = manifestOf(scene);

    await startScenes(first, manifest, "StartTwice");
    await startScenes(second, manifest, "StartTwice");
    const built = owners.length;
    await first.stop();

    expect({
      built,
      ownEngines: [owners[0] === first, owners[1] === second],
      cleanups,
    }).toEqual({ built: 2, ownEngines: [true, true], cleanups: 1 });
  });

  it("two onEnter calls both run in call order", async () => {
    const engine = await boot();
    const order: string[] = [];
    const scene = defineScene("StartOrder", () => {
      onEnter(() => {
        order.push("first");
      });
      onEnter(async () => {
        await Promise.resolve();
        order.push("second");
      });
    });

    await startScenes(engine, manifestOf(scene), "StartOrder");

    expect(order).toEqual(["first", "second"]);
  });

  it("a throwing factory rejects, disposes once, leaves no disposable", async () => {
    const engine = await boot();
    const ok = defineScene("StartOk", () => {});
    await startScenes(engine, manifestOf(ok), "StartOk");
    const before = engine.disposables.size;
    const failure = new Error("factory failed");
    let cleanups = 0;
    const bad = defineScene("StartBad", () => {
      onCleanup(() => {
        cleanups++;
      });
      throw failure;
    });

    const outcome = await startScenes(engine, manifestOf(bad), "StartBad").then(
      () => ({ rejected: false as const }),
      (error: unknown) => ({ rejected: true as const, error }),
    );
    const afterRejection = { cleanups, size: engine.disposables.size };
    await engine.stop();

    expect({ outcome, afterRejection, cleanupsAfterStop: cleanups }).toEqual({
      outcome: { rejected: true, error: failure },
      afterRejection: { cleanups: 1, size: before },
      cleanupsAfterStop: 1,
    });
  });

  it("an unknown or undefined main enters nothing", async () => {
    const engine = await boot();
    const counts = { factory: 0, enter: 0 };
    const scene = defineScene("StartKnown", () => {
      counts.factory++;
      onEnter(() => {
        counts.enter++;
      });
    });
    const manifest = manifestOf(scene);

    const unknown = await startScenes(engine, manifest, "Nope");
    const missing = await startScenes(engine, manifest, undefined);

    expect({ unknown, missing, counts }).toEqual({
      unknown: undefined,
      missing: undefined,
      counts: { factory: 0, enter: 0 },
    });
  });

  it("an empty manifest runs nothing", async () => {
    const engine = await boot();
    const before = engine.disposables.size;

    const result = await startScenes(engine, manifestOf(), "StartMain");

    expect({ result, size: engine.disposables.size }).toEqual({ result: undefined, size: before });
  });
});
