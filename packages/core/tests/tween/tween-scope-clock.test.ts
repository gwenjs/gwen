/**
 * @file A tween follows the scope that made it: still while it is paused, released with it.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { defineSystem } from "@gwenjs/core/system";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";
import { useTween } from "../../src/tween/runtime/use-tween";
import { useSequence } from "../../src/tween/runtime/use-sequence";
import { TweenPlugin } from "../../src/tween/engine-plugin";
import type { TweenPluginOptions } from "../../src/tween/engine-plugin";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function openEngine(options: TweenPluginOptions = {}): Promise<Engine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.use(TweenPlugin(options));
  return engine;
}

interface Armed<T> {
  readonly scope: IGwenScope;
  readonly value: T;
}

/** Run `build` in the factory of a system and keep its scope, taken with the public kit accessor. */
async function arm<T>(engine: Engine, name: string, build: () => T): Promise<Armed<T>> {
  let taken: Armed<T> | null = null;
  await engine.use(
    defineSystem(name, () => {
      const scope = getCurrentScope();
      if (scope !== null) taken = { scope, value: build() };
    })(),
  );
  if (taken === null) throw new Error("no scope in the system factory");
  return taken;
}

async function frames(engine: Engine, count: number): Promise<void> {
  for (let i = 0; i < count; i++) await engine.advance(1 / 60);
}

/** A number tween that plays 0 to 100 in one second. */
function slide(): NonNullable<ReturnType<typeof useTween<number>>> {
  const tween = useTween<number>({ duration: 1, easing: "linear" });
  if (tween === null) throw new Error("the tween pool dropped the claim");
  tween.play({ from: 0, to: 100 });
  return tween;
}

describe("a tween follows its scope", () => {
  it("paused scope tween is still and resumes", async () => {
    const engine = await openEngine();
    const { scope, value: tween } = await arm(engine, "slider", slide);

    await frames(engine, 6);
    const before = tween.value;
    expect(before).toBeGreaterThan(0);

    scope.pause();
    await frames(engine, 30);
    expect(tween.value).toBe(before);

    scope.resume();
    await frames(engine, 6);
    expect(tween.value).toBeGreaterThan(before);
  });

  it("tween slot is released on dispose", async () => {
    const engine = await openEngine({ poolSize: 1, poolPolicy: { onExhausted: "throw" } });
    const { scope, value: tween } = await arm(engine, "owner", slide);

    await frames(engine, 6);
    const before = tween.value;
    expect(before).toBeGreaterThan(0);

    scope.dispose();
    const after = tween.value;
    await frames(engine, 6);
    expect(tween.value).toBe(after);

    // the only slot is free again: a second claim does not throw
    const again = engine.run(() => useTween<number>({ duration: 1 }));
    expect(again).not.toBeNull();
  });

  it("wait step after a tween step is frozen by pause", async () => {
    const engine = await openEngine();
    let completed = 0;
    const { scope } = await arm(engine, "sequence", () => {
      const tween = useTween<number>({ duration: 0.1, easing: "linear" });
      if (tween === null) throw new Error("the tween pool dropped the claim");
      const sequence = useSequence([{ tween, from: 0, to: 1 }, { wait: 0.1 }]);
      sequence.onComplete(() => {
        completed++;
      });
      sequence.play();
    });

    // the tween step ends at frame 6: the wait step has just started
    await frames(engine, 7);
    expect(completed).toBe(0);

    scope.pause();
    await frames(engine, 30);
    expect(completed).toBe(0);

    scope.resume();
    await frames(engine, 8);
    expect(completed).toBe(1);
  });

  it("no-scope tween advances while paused scope tween is still", async () => {
    const engine = await openEngine();
    const { scope, value: scoped } = await arm(engine, "scoped", slide);
    const free = engine.run(slide);

    scope.pause();
    await frames(engine, 6);
    expect(scoped.value).toBe(0);
    expect(free.value).toBeGreaterThan(0);
  });
});
