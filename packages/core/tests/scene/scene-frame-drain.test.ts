/**
 * @file A request asked inside a frame waits for the end of that frame; a navigation on a
 * stopping or stopped engine is refused. Real engines, through `startScenes`, the `scenes`
 * service and `engine.advance`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { boot, gate, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

/** What a navigation settled with: its value, or `{ rejected }` when it rejected. */
function outcomeOf(move: Promise<NavigationResult>): Promise<unknown> {
  return move.then(
    (result) => result,
    (rejected: unknown) => ({ rejected }),
  );
}

/** Wait until `engine` has left `running`: `stop()` sets `stopping` before its first await. */
async function untilStopping(engine: GwenEngine): Promise<void> {
  while (engine.state === "running") await Promise.resolve();
}

/**
 * Make every frame of `engine` await a macrotask after the systems ran, as a frame with an async
 * plugin hook does. A frame that never awaits ends before any microtask can run.
 */
function slowFrames(engine: GwenEngine): void {
  engine.hooks.hook(
    "engine:after-update",
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      }),
  );
}

describe("scene navigation and the frame", () => {
  it("a system replacing twice per frame enters each level once, after the frame", async () => {
    const engine = await boot();
    const log: string[] = [];
    const born: number[] = [];
    const ticks = new Map<number, number>();
    const moves: Promise<NavigationResult>[] = [];
    // Level `n` is the n-th factory run: its system asks for level n+1 twice, with the same params.
    const Level = defineScene("level", () => {
      const own = born.push(born.length + 1);
      useSystem(
        defineSystem(`Level${own}`, () => {
          onUpdate(() => {
            ticks.set(own, (ticks.get(own) ?? 0) + 1);
            const navigator = navigatorOf(engine);
            moves.push(navigator.replace("level", { n: own + 1 }));
            moves.push(navigator.replace("level", { n: own + 1 }));
          });
        })(),
      );
      onEnter((params) => {
        log.push(`enter:${String(params?.n)}`);
      });
    });
    slowFrames(engine);
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));
    await startScenes(engine, manifestOf(Level), undefined);
    await navigatorOf(engine).replace("level", { n: 1 });

    await engine.advance(1 / 60);
    await moves[0];
    await engine.advance(1 / 60);
    const results = await Promise.all(moves);

    expect({
      born,
      entered: log.filter((line) => line.startsWith("enter")),
      log,
      ticks: [1, 2, 3].map((own) => ticks.get(own) ?? 0),
      oks: results.map((result) => result.ok),
    }).toEqual({
      born: [1, 2, 3],
      entered: ["enter:1", "enter:2", "enter:3"],
      log: ["enter:1", "afterTick", "enter:2", "afterTick", "enter:3"],
      ticks: [1, 1, 0],
      oks: [true, true, true, true],
    });
  });

  it("a replace inside onUpdate enters the new scene after the frame", async () => {
    const engine = await boot();
    const log: string[] = [];
    let asked = false;
    let move: Promise<NavigationResult> | undefined;
    const A = defineScene("A", () => {
      useSystem(
        defineSystem("DrainAsk", () => {
          onUpdate(() => {
            if (asked) return;
            asked = true;
            log.push("update");
            move = navigatorOf(engine).replace("B");
          });
        })(),
      );
    });
    const B = defineScene("B", () => {
      log.push("factory:B");
      onEnter(() => {
        log.push("enter:B");
      });
    });
    slowFrames(engine);
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));
    await startScenes(engine, manifestOf(A, B), "A");

    await engine.advance(1 / 60);
    const result = await move;

    expect({ log, result, current: navigatorOf(engine).current }).toEqual({
      log: ["update", "afterTick", "factory:B", "enter:B"],
      result: { ok: true, scene: "B", from: "A" },
      current: "B",
    });
  });

  it("a replace asked in a frame with no awake scene resolves after the frame", async () => {
    const engine = await boot();
    const log: string[] = [];
    let move: Promise<NavigationResult> | undefined;
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(engine, manifestOf(B), undefined);
    slowFrames(engine);
    engine.hooks.hook("engine:tick", () => {
      log.push("tick");
      move ??= navigatorOf(engine).replace("B");
    });
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));

    await engine.advance(1 / 60);
    const result = await move;

    expect({ log, result }).toEqual({
      log: ["tick", "afterTick", "enter:B"],
      result: { ok: true, scene: "B", from: null },
    });
  });

  it("a replace on engine B during a frame of engine A drains at once", async () => {
    const first = await boot();
    const second = await boot();
    const log: string[] = [];
    const open = gate();
    const held = gate();
    let frameOpen = false;
    let askedZ: Promise<NavigationResult> | undefined;
    const entering = (name: string): SceneFactory =>
      defineScene(name, () => {
        onEnter(() => {
          log.push(`enter:${name}`);
        });
      });
    await startScenes(
      first,
      manifestOf(
        defineScene("X", () => {}),
        entering("Z"),
      ),
      "X",
    );
    await startScenes(second, manifestOf(entering("Y")), undefined);
    first.hooks.hook("engine:tick", async () => {
      askedZ ??= navigatorOf(first).replace("Z");
      frameOpen = true;
      held.open();
      await open.promise;
    });

    try {
      const frame = first.advance(1 / 60).finally(() => {
        frameOpen = false;
      });
      await held.promise;
      const result = await navigatorOf(second).replace("Y");
      const during = { stillOpen: frameOpen, log: [...log] };
      open.open();
      await frame;
      const zResult = await askedZ;

      expect({ result, during, zResult, log }).toEqual({
        result: { ok: true, scene: "Y", from: null },
        during: { stillOpen: true, log: ["enter:Y"] },
        zResult: { ok: true, scene: "Z", from: "X" },
        log: ["enter:Y", "enter:Z"],
      });
    } finally {
      open.open(); // the engine stop must never wait on this gate
    }
  });

  it("a replace after engine.stop resolves stopped", async () => {
    const engine = await boot();
    const log: string[] = [];
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        B,
      ),
      "A",
    );
    const navigator = navigatorOf(engine);
    await engine.stop();

    const outcome = await outcomeOf(navigator.replace("B"));

    expect({ outcome, log }).toEqual({ outcome: { ok: false, reason: "stopped" }, log: [] });
  });

  it("a replace asked in a frame then engine.stop resolves stopped", async () => {
    const engine = await boot();
    const log: string[] = [];
    const open = gate();
    const held = gate();
    let move: Promise<NavigationResult> | undefined;
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        B,
      ),
      "A",
    );
    engine.hooks.hook("engine:tick", async () => {
      move ??= navigatorOf(engine).replace("B");
      held.open();
      await open.promise;
    });

    try {
      const frame = engine.advance(1 / 60);
      await held.promise;
      const stopping = engine.stop();
      await untilStopping(engine);
      open.open();
      await frame;
      const outcome = move === undefined ? "never asked" : await outcomeOf(move);
      await stopping;

      expect({ outcome, log }).toEqual({ outcome: { ok: false, reason: "stopped" }, log: [] });
    } finally {
      open.open(); // the engine stop must never wait on this gate
    }
  });

  it("a request pending when engine.stop starts resolves stopped", async () => {
    const engine = await boot();
    const log: string[] = [];
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        B,
      ),
      "A",
    );

    const move = navigatorOf(engine).replace("B"); // pending: it runs at the next microtask
    const stopping = engine.stop();
    const outcome = await outcomeOf(move);
    await stopping;

    expect({ outcome, log }).toEqual({ outcome: { ok: false, reason: "stopped" }, log: [] });
  });

  it("a replace asked in a fixed-step step enters the scene after the display frame", async () => {
    const engine = await boot({ physicsHz: 60 });
    const log: string[] = [];
    let move: Promise<NavigationResult> | undefined;
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        B,
      ),
      "A",
    );
    slowFrames(engine);
    engine.hooks.hook("engine:tick", () => {
      log.push("tick");
      move ??= navigatorOf(engine).replace("B");
    });
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));

    await engine.advance(1 / 60);
    let settled = false;
    void move?.then(() => {
      settled = true;
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect({ settled, log, result: settled ? await move : "pending" }).toEqual({
      settled: true,
      log: ["tick", "afterTick", "enter:B"],
      result: { ok: true, scene: "B", from: "A" },
    });
  });

  it("a replace asked just before a fixed-step advance enters the scene after it", async () => {
    const engine = await boot({ physicsHz: 60 });
    const log: string[] = [];
    const B = defineScene("B", () => {
      onEnter(() => {
        log.push("enter:B");
      });
    });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        B,
      ),
      "A",
    );
    slowFrames(engine);
    engine.hooks.hook("engine:tick", () => void log.push("tick"));
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));

    const move = navigatorOf(engine).replace("B");
    await engine.advance(1 / 60);
    let settled = false;
    void move.then(() => {
      settled = true;
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect({ settled, log }).toEqual({ settled: true, log: ["tick", "afterTick", "enter:B"] });
  });

  it("a request asked after a frame is entered before the next macrotask", async () => {
    const engine = await boot();
    const log: string[] = [];
    let first: Promise<NavigationResult> | undefined;
    const entering = (name: string): SceneFactory =>
      defineScene(name, () => {
        onEnter(() => {
          log.push(`enter:${name}`);
        });
      });
    await startScenes(
      engine,
      manifestOf(
        defineScene("A", () => {}),
        entering("B"),
        entering("C"),
      ),
      "A",
    );
    slowFrames(engine);
    engine.hooks.hook("engine:tick", () => {
      first ??= navigatorOf(engine).replace("B");
    });
    engine.hooks.hook("engine:afterTick", () => void log.push("afterTick"));

    await engine.advance(1 / 60);
    await first;
    const inFrameLog = [...log];
    // Let the first move finish for good: its own end must not drain the next request.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    // Outside any frame now: the drain is a microtask, so the move ends before a timer set first.
    let timerFired = false;
    setTimeout(() => {
      timerFired = true;
    }, 0);
    const second = await navigatorOf(engine).replace("C");

    expect({ inFrameLog, second, timerFired, log }).toEqual({
      inFrameLog: ["afterTick", "enter:B"],
      second: { ok: true, scene: "C", from: "B" },
      timerFired: false,
      log: ["afterTick", "enter:B", "enter:C"],
    });
  });
});
