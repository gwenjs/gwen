/**
 * @file useTimer: a timer owned by the scope that made it, driven through the public API only.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import * as systemEntry from "@gwenjs/core/system";
import { defineSystem, useTimer } from "@gwenjs/core/system";
import { GwenError } from "@gwenjs/schema";
import type { IGwenScope } from "@gwenjs/schema";
import { getCurrentScope } from "@gwenjs/kit";
import * as root from "../../src/index";
import * as systemIndex from "../../src/system/index";

type Engine = Awaited<ReturnType<typeof createEngine>>;

const engines: Engine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function openEngine(): Promise<Engine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  return engine;
}

/** What a system factory built, with the scope it ran in. */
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

/** A counter the callbacks of one test share. */
function counter(): { fired: () => number; bump: () => void } {
  let n = 0;
  return {
    fired: () => n,
    bump: () => {
      n++;
    },
  };
}

describe("useTimer", () => {
  it("one-shot fires at frame 6, repeat fires twice", async () => {
    expect(typeof useTimer).toBe("function");
    const engine = await openEngine();
    const once = counter();
    const every = counter();
    const zero = counter();
    const { value } = await arm(engine, "rule", () => ({
      once: useTimer(0.1, once.bump),
      every: useTimer(0.05, every.bump, { repeat: true }),
      zero: useTimer(0, zero.bump, { repeat: true }),
    }));

    await frames(engine, 5);
    expect(once.fired()).toBe(0);
    expect(value.once.done).toBe(false);
    expect(value.once.remaining).toBeCloseTo(0.1 - 5 / 60, 6);

    await frames(engine, 1);
    expect(once.fired()).toBe(1);
    expect(value.once.done).toBe(true);
    expect(value.once.remaining).toBe(0);
    expect(every.fired()).toBe(2);

    await frames(engine, 30);
    expect(once.fired()).toBe(1);
    // repeat with 0 s is one shot, not an endless loop
    expect(zero.fired()).toBe(1);
    expect(value.zero.done).toBe(true);
  });

  it("repeat with seconds within the rounding slack is one shot, not an endless loop", async () => {
    expect(typeof useTimer).toBe("function");
    const engine = await openEngine();
    let calls = 0;
    let stop: () => void = () => {};
    await arm(engine, "tiny", () => {
      // the guard cancels after 3 calls, so a catch-up loop that does not end still returns
      const timer = useTimer(
        1e-12,
        () => {
          calls++;
          if (calls >= 3) stop();
        },
        { repeat: true },
      );
      stop = () => timer.cancel();
    });

    await frames(engine, 1);
    expect(calls).toBe(1);
  });

  it("zero second timer fires on the first frame", async () => {
    expect(typeof useTimer).toBe("function");
    const engine = await openEngine();
    const once = counter();
    const repeated = counter();
    await arm(engine, "zero", () => {
      useTimer(0, once.bump);
      useTimer(0, repeated.bump, { repeat: true });
    });
    expect(once.fired()).toBe(0);
    expect(repeated.fired()).toBe(0);

    await frames(engine, 1);
    expect(once.fired()).toBe(1);
    expect(repeated.fired()).toBe(1);
  });

  it("paused scope timer waits and resumes", async () => {
    expect(typeof useTimer).toBe("function");
    const engine = await openEngine();
    const once = counter();
    const every = counter();
    const { scope } = await arm(engine, "pausable", () => {
      useTimer(0.1, once.bump);
      useTimer(0.05, every.bump, { repeat: true });
    });

    scope.pause();
    await frames(engine, 30);
    expect(once.fired()).toBe(0);
    expect(every.fired()).toBe(0);

    scope.resume();
    await frames(engine, 6);
    expect(once.fired()).toBe(1);
    expect(every.fired()).toBe(2);
  });

  it("pause on engine A leaves B timer running", async () => {
    expect(typeof useTimer).toBe("function");
    const engineA = await openEngine();
    const engineB = await openEngine();
    const a = counter();
    const b = counter();
    const armedA = await arm(engineA, "a", () => useTimer(0.1, a.bump));
    await arm(engineB, "b", () => useTimer(0.1, b.bump));

    armedA.scope.pause();
    await frames(engineA, 12);
    await frames(engineB, 12);
    expect(a.fired()).toBe(0);
    expect(b.fired()).toBe(1);
  });

  it("disposed scope never fires, cancel twice is harmless", async () => {
    expect(typeof useTimer).toBe("function");
    const engine = await openEngine();
    const late = counter();
    const stopped = counter();
    const { scope, value } = await arm(engine, "owner", () => ({
      late: useTimer(5, late.bump),
      stopped: useTimer(0.1, stopped.bump),
    }));

    value.stopped.cancel();
    expect(value.stopped.done).toBe(true);
    expect(() => value.stopped.cancel()).not.toThrow();

    await frames(engine, 60);
    scope.dispose();
    await frames(engine, 400);
    expect(late.fired()).toBe(0);
    expect(stopped.fired()).toBe(0);
  });

  it("outside an engine throws CORE:OUTSIDE_ENGINE_CONTEXT", () => {
    expect(typeof useTimer).toBe("function");
    let thrown: unknown = null;
    try {
      useTimer(1, () => {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GwenError);
    expect(thrown instanceof GwenError && thrown.code).toBe("CORE:OUTSIDE_ENGINE_CONTEXT");
    expect(thrown instanceof GwenError && thrown.message).toMatch(
      /^\[useTimer\(\)\] Called outside /,
    );
  });

  it("exported by system/index, not the root", () => {
    expect(typeof systemIndex.useTimer).toBe("function");
    expect("useTimer" in root).toBe(false);
    expect(systemEntry.useTimer).toBe(systemIndex.useTimer);
  });
});
