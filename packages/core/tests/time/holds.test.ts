import { afterEach, describe, expect, it } from "vitest";
import type { EngineErrorPayload, GwenEngineTime, GwenHoldReason } from "@gwenjs/schema";

import { createEngine } from "../../src/node";
import { CoreErrorCodes, type GwenEngine } from "../../src/index";

const opened: GwenEngine[] = [];

async function open(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16 });
  opened.push(engine);
  return engine;
}

/** The time facet of `engine`. Fails on the assertion when the engine has none. */
function timeOf(engine: GwenEngine): GwenEngineTime {
  expect(engine.time, "engine.time").toBeDefined();
  return engine.time;
}

/** One macrotask: lets a rejected listener reach its handler. */
function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

afterEach(async () => {
  for (const engine of opened.splice(0)) {
    await engine.stop();
  }
});

describe("simulation holds", () => {
  it("two holds add up and release", async () => {
    const time = timeOf(await open());
    expect(time.simulationHoldReasons).toEqual([]);
    expect(time.simulationPaused).toBe(false);

    const menu = time.holdSimulation("menu");
    const cutscene = time.holdSimulation("cutscene");
    expect(time.simulationHoldReasons).toEqual(["menu", "cutscene"]);
    expect(time.simulationPaused).toBe(true);

    menu();
    expect(time.simulationHoldReasons).toEqual(["cutscene"]);
    expect(time.simulationPaused).toBe(true);

    cutscene();
    expect(time.simulationHoldReasons).toEqual([]);
    expect(time.simulationPaused).toBe(false);
  });

  it("a double release keeps other holds", async () => {
    const time = timeOf(await open());
    const menu = time.holdSimulation("menu");
    time.holdSimulation("cutscene");
    menu();
    menu();
    expect(time.simulationHoldReasons).toEqual(["cutscene"]);
    expect(time.simulationPaused).toBe(true);

    const first = time.holdSimulation("overlay");
    time.holdSimulation("overlay");
    time.holdSimulation("overlay");
    first();
    first();
    expect(time.simulationHoldReasons).toEqual(["cutscene", "overlay", "overlay"]);
  });

  it("pause and resume fire once", async () => {
    const engine = await open();
    const time = timeOf(engine);
    const events: Array<{ readonly event: string; readonly reasons: readonly GwenHoldReason[] }> =
      [];
    engine.hooks.hook("engine:pause", (reasons) => {
      events.push({ event: "pause", reasons });
    });
    engine.hooks.hook("engine:resume", (reasons) => {
      events.push({ event: "resume", reasons });
    });

    const menu = time.holdSimulation("menu");
    const second = time.holdSimulation("cutscene");
    expect(events).toEqual([{ event: "pause", reasons: ["menu"] }]);

    menu();
    expect(events).toHaveLength(1);
    second();
    expect(events).toEqual([
      { event: "pause", reasons: ["menu"] },
      { event: "resume", reasons: [] },
    ]);

    time.holdSimulation("overlay")();
    expect(events).toEqual([
      { event: "pause", reasons: ["menu"] },
      { event: "resume", reasons: [] },
      { event: "pause", reasons: ["overlay"] },
      { event: "resume", reasons: [] },
    ]);
  });

  it("a hold never writes timeScale", async () => {
    const engine = await open();
    const time = timeOf(engine);
    const scales: string[] = [];
    engine.hooks.hook("engine:timescale", (scale, previous) => {
      scales.push(`${previous}>${scale}`);
    });

    time.timeScale = 0.5;
    time.holdSimulation("menu")();
    expect(time.timeScale).toBe(0.5);
    expect(engine.timeScale).toBe(0.5);
    const held = time.holdSimulation("menu");
    expect(time.timeScale).toBe(0.5);
    held();

    time.timeScale = 0.5;
    time.timeScale = 1;
    expect(scales).toEqual(["1>0.5", "0.5>1"]);

    time.timeScale = 0;
    time.holdSimulation("menu")();
    expect(time.timeScale).toBe(0);
    expect(engine.timeScale).toBe(0);
  });

  it("two engines keep their own holds", async () => {
    const a = await open();
    const b = await open();
    const holdsOfB = timeOf(b);
    const release = timeOf(a).holdSimulation("menu");
    expect(timeOf(a).simulationPaused).toBe(true);
    expect(holdsOfB.simulationPaused).toBe(false);
    expect(holdsOfB.simulationHoldReasons).toEqual([]);

    const onB = holdsOfB.holdSimulation("cutscene");
    await a.stop();
    expect(holdsOfB.simulationPaused).toBe(true);
    expect(holdsOfB.simulationHoldReasons).toEqual(["cutscene"]);
    release();
    onB();
    expect(holdsOfB.simulationPaused).toBe(false);
  });

  it("pausable false makes holds no-ops", async () => {
    const engine = await open();
    const time = timeOf(engine);
    const events: string[] = [];
    engine.hooks.hook("engine:pause", () => {
      events.push("pause");
    });
    engine.hooks.hook("engine:resume", () => {
      events.push("resume");
    });
    time.pausable = false;

    const release = time.holdSimulation("menu");
    expect(typeof release).toBe("function");
    expect(time.simulationPaused).toBe(false);
    expect(time.simulationHoldReasons).toEqual([]);
    release();
    expect(events).toEqual([]);
  });

  it("a failing listener undoes nothing", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      for (const mode of ["throws", "rejects"] as const) {
        const engine = await open();
        const time = timeOf(engine);
        const boom = new Error(`listener ${mode}`);
        const fail = async (): Promise<void> => {
          await Promise.resolve();
          throw boom;
        };
        const failing = (): void | Promise<void> => {
          if (mode === "rejects") return fail();
          throw boom;
        };
        const errors: EngineErrorPayload[] = [];
        const later: string[] = [];
        engine.hooks.hook("engine:error", (payload) => {
          errors.push(payload);
        });
        for (const name of ["engine:pause", "engine:resume"] as const) {
          engine.hooks.hook(name, failing);
          engine.hooks.hook(name, () => {
            later.push(name);
          });
        }
        engine.hooks.hook("engine:timescale", failing);
        engine.hooks.hook("engine:timescale", () => {
          later.push("engine:timescale");
        });

        const release = time.holdSimulation("menu");
        expect(time.simulationHoldReasons, mode).toEqual(["menu"]);
        expect(time.simulationPaused, mode).toBe(true);
        time.timeScale = 0.25;
        expect(time.timeScale, mode).toBe(0.25);
        release();
        expect(time.simulationPaused, mode).toBe(false);
        await nextMacrotask();

        expect(later, mode).toEqual(["engine:pause", "engine:timescale", "engine:resume"]);
        expect(
          errors.map((error) => error.source),
          mode,
        ).toEqual(["engine:pause", "engine:timescale", "engine:resume"]);
        for (const error of errors) {
          expect(error.level, mode).toBe("error");
          expect(error.code, mode).toBe(CoreErrorCodes.PLUGIN_RUNTIME_ERROR);
          expect(error.cause, mode).toBe(boom);
        }
      }
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("no reason holds game", async () => {
    const engine = await open();
    const time = timeOf(engine);
    const payloads: Array<readonly GwenHoldReason[]> = [];
    engine.hooks.hook("engine:pause", (reasons) => {
      payloads.push(reasons);
    });
    time.holdSimulation();
    expect(time.simulationHoldReasons).toEqual(["game"]);
    expect(payloads).toEqual([["game"]]);
  });

  it("a release after stop is safe", async () => {
    const engine = await open();
    const time = timeOf(engine);
    const release = time.holdSimulation("menu");
    await engine.stop();
    release();
    expect(time.simulationHoldReasons).toEqual([]);
    expect(time.simulationPaused).toBe(false);
  });
});
