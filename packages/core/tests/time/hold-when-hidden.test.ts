import { afterEach, describe, expect, it } from "vitest";

import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/index";
import { holdWhenHidden, type VisibilitySource } from "../../src/engine/hold-when-hidden";

/** A visibility source the test drives by hand. */
class FakeSource implements VisibilitySource {
  visibilityState = "visible";
  private readonly listeners: Array<() => void> = [];

  get listenerCount(): number {
    return this.listeners.length;
  }
  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.push(listener);
  }
  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    const at = this.listeners.indexOf(listener);
    if (at !== -1) this.listeners.splice(at, 1);
  }
  set(state: "visible" | "hidden"): void {
    this.visibilityState = state;
    for (const listener of this.listeners.slice()) listener();
  }
}

/** The dt of every `engine:update` call of one engine, in call order. */
interface Passes {
  readonly dts: number[];
  /** Calls with dt > 0: the steps of the simulation. */
  steps(): number;
}

/** Hooks counted on one engine. */
interface Counts {
  pauses: number;
  resumes: number;
}

const opened: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of opened.splice(0)) {
    await engine.stop();
  }
});

async function open(physicsHz: number): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16, physicsHz });
  opened.push(engine);
  await engine.startExternal();
  return engine;
}

function watch(engine: GwenEngine): Passes {
  const dts: number[] = [];
  engine.hooks.hook("engine:update", (dt) => {
    dts.push(dt);
  });
  return { dts, steps: () => dts.filter((dt) => dt > 0).length };
}

function count(engine: GwenEngine): Counts {
  const counts: Counts = { pauses: 0, resumes: 0 };
  engine.hooks.hook("engine:pause", () => {
    counts.pauses += 1;
  });
  engine.hooks.hook("engine:resume", () => {
    counts.resumes += 1;
  });
  return counts;
}

/** Runs one frame and returns the dts of the passes it made. */
async function frame(engine: GwenEngine, passes: Passes, seconds: number): Promise<number[]> {
  const from = passes.dts.length;
  await engine.advance(seconds);
  return passes.dts.slice(from);
}

function r4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

describe("holdWhenHidden", () => {
  it("a hidden source holds the variable loop, the return frame stays held with dt 0 and the frame after steps once", async () => {
    const engine = await open(0);
    const passes = watch(engine);
    const source = new FakeSource();
    holdWhenHidden(engine, source);

    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
    await frame(engine, passes, 1 / 60);
    expect(passes.steps()).toBe(0);

    source.set("visible");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
    expect(await frame(engine, passes, 0.4)).toEqual([0]);
    expect(engine.time.simulationHoldReasons).toEqual([]);

    const next = await frame(engine, passes, 1 / 60);
    expect(next.map(r4)).toEqual([0.0167]);
  });

  it("a hidden source holds the fixed loop, the return frame is one pass of dt 0 with 0 step and the frame after steps once", async () => {
    const engine = await open(60);
    const passes = watch(engine);
    const source = new FakeSource();
    holdWhenHidden(engine, source);

    source.set("hidden");
    expect(await frame(engine, passes, 1 / 60)).toEqual([0]);

    source.set("visible");
    expect(await frame(engine, passes, 0.4)).toEqual([0]);
    expect(engine.time.simulationHoldReasons).toEqual([]);

    const next = await frame(engine, passes, 1 / 60);
    expect(next.filter((dt) => dt > 0).length).toBe(1);
  });

  it("a pause hold and a hidden tab: the hidden hold ends after the return frame, the overlay stays until its release", async () => {
    const engine = await open(0);
    const passes = watch(engine);
    const source = new FakeSource();
    holdWhenHidden(engine, source);
    const releaseOverlay = engine.time.holdSimulation("overlay");

    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["overlay", "hidden"]);
    source.set("visible");
    expect(engine.time.simulationHoldReasons).toEqual(["overlay", "hidden"]);

    await frame(engine, passes, 0.4);
    expect(engine.time.simulationHoldReasons).toEqual(["overlay"]);

    releaseOverlay();
    expect(engine.time.simulationHoldReasons).toEqual([]);
  });

  it("pauseWhenHidden false takes no hold and the variable frame back steps once with dt 0.1", async () => {
    const engine = await open(0);
    const passes = watch(engine);
    const source = new FakeSource();
    engine.time.pauseWhenHidden = false;
    holdWhenHidden(engine, source);

    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual([]);
    source.set("visible");
    const back = await frame(engine, passes, 0.4);

    expect(back.map(r4)).toEqual([0.1]);
    expect(engine.time.simulationHoldReasons).toEqual([]);

    // the opt-out is the only reason there was no hold
    engine.time.pauseWhenHidden = true;
    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
  });

  it("pauseWhenHidden false takes no hold and the fixed frame back makes 2 steps", async () => {
    const engine = await open(60);
    const passes = watch(engine);
    const source = new FakeSource();
    engine.time.pauseWhenHidden = false;
    holdWhenHidden(engine, source);

    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual([]);
    source.set("visible");
    const back = await frame(engine, passes, 0.4);

    expect(back.filter((dt) => dt > 0).length).toBe(2);
    expect(engine.time.simulationHoldReasons).toEqual([]);

    // the opt-out is the only reason there was no hold
    engine.time.pauseWhenHidden = true;
    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
  });

  it("hidden twice, or hidden at call time, takes one hold released once", async () => {
    const engine = await open(0);
    const passes = watch(engine);
    const counts = count(engine);
    const source = new FakeSource();
    source.visibilityState = "hidden";
    holdWhenHidden(engine, source);
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);

    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
    expect(counts.pauses).toBe(1);

    source.set("visible");
    await frame(engine, passes, 1 / 60);
    expect(engine.time.simulationHoldReasons).toEqual([]);
    expect(counts.resumes).toBe(1);

    // hidden, visible (the release is pending), hidden again before any frame
    source.set("hidden");
    source.set("visible");
    source.set("hidden");
    await frame(engine, passes, 1 / 60);
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
    expect(counts.pauses).toBe(2);
    expect(counts.resumes).toBe(1);

    source.set("visible");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);
    await frame(engine, passes, 1 / 60);
    expect(engine.time.simulationHoldReasons).toEqual([]);
    expect(counts.pauses).toBe(2);
    expect(counts.resumes).toBe(2);
  });

  it("engine stop removes the listener and releases the hold", async () => {
    const engine = await open(0);
    const source = new FakeSource();
    holdWhenHidden(engine, source);
    source.set("hidden");
    expect(source.listenerCount).toBe(1);

    await engine.stop();

    expect(source.listenerCount).toBe(0);
    expect(engine.time.simulationHoldReasons).toEqual([]);
  });

  it("the returned function stops watching and is safe to call twice", async () => {
    const engine = await open(0);
    const source = new FakeSource();
    const stop = holdWhenHidden(engine, source);
    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual(["hidden"]);

    stop();
    stop();

    expect(source.listenerCount).toBe(0);
    expect(engine.time.simulationHoldReasons).toEqual([]);
    source.set("hidden");
    expect(engine.time.simulationHoldReasons).toEqual([]);
  });

  it("stopping engine A keeps the listener and the hold of engine B on one source", async () => {
    const engineA = await open(0);
    const engineB = await open(0);
    const passesB = watch(engineB);
    const source = new FakeSource();
    holdWhenHidden(engineA, source);
    holdWhenHidden(engineB, source);
    source.set("hidden");
    expect(source.listenerCount).toBe(2);

    await engineA.stop();

    expect(source.listenerCount).toBe(1);
    expect(engineA.time.simulationHoldReasons).toEqual([]);
    expect(engineB.time.simulationHoldReasons).toEqual(["hidden"]);
    source.set("visible");
    await frame(engineB, passesB, 1 / 60);
    expect(engineB.time.simulationHoldReasons).toEqual([]);
  });

  it("bootstrap exports holdWhenHidden", async () => {
    const bootstrap: Record<string, unknown> = await import("../../src/bootstrap");
    expect(Object.keys(bootstrap)).toContain("holdWhenHidden");
  });
});
