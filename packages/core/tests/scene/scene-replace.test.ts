/** @file `replace` of the scene navigator, through `startScenes` and `engine.inject("scenes")`. */

import { afterEach, describe, expect, it } from "vitest";
import { CoreErrorCodes } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { onCleanup } from "../../src/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    ReplaceHeld: {};
  }
}

afterEach(stopEngines);

describe("scene replace", () => {
  it("unknown scene rejects SCENE_UNKNOWN", async () => {
    const engine = await boot();
    const empty = await boot();
    await startScenes(engine, manifestOf(...plainScenes("A", "B")), "A");
    await startScenes(empty, manifestOf(), undefined);

    const listed = await rejectionOf(navigatorOf(engine).replace("Nope"));
    const none = await rejectionOf(navigatorOf(empty).replace("Nope"));

    const text = (known: string): unknown =>
      expect.stringContaining(`Scene "Nope" is not registered. Known scenes: ${known}.`);
    expect([listed, none]).toMatchObject([
      { code: CoreErrorCodes.SCENE_UNKNOWN, message: text("A, B") },
      { code: CoreErrorCodes.SCENE_UNKNOWN, message: text("none") },
    ]);
    expect([navigatorOf(engine).current, navigatorOf(empty).current]).toEqual(["A", null]);
  });

  it("hold navigation during the move", async () => {
    const engine = await boot();
    const exiting = gate();
    const leaving = gate();
    const seen: unknown[] = [];
    let ticks = 0;
    const Counter = defineSystem("ReplaceCounter", () => {
      onUpdate(() => {
        ticks++;
      });
    });
    const A = defineScene("A", () => {
      onExit(async () => {
        seen.push(["exit", [...engine.time.simulationHoldReasons], navigatorOf(engine).current]);
        leaving.open();
        await exiting.promise;
      });
    });
    const B = defineScene("B", () => {
      useSystem(Counter());
      onEnter(() => {
        seen.push(["enter", navigatorOf(engine).current]);
      });
    });
    try {
      await startScenes(engine, manifestOf(A, B), "A");

      const moving = navigatorOf(engine).replace("B");
      await leaving.promise;
      await engine.advance(1 / 60);
      const ticksDuring = ticks;
      exiting.open();
      await moving;
      const reasonsAfter = [...engine.time.simulationHoldReasons];
      await engine.advance(1 / 60);

      expect({ seen, ticksDuring, reasonsAfter, ticksAfter: ticks }).toEqual({
        seen: [
          ["exit", ["navigation"], "A"],
          ["enter", "A"],
        ],
        ticksDuring: 0,
        reasonsAfter: [],
        ticksAfter: 1,
      });
    } finally {
      exiting.open(); // the engine stop must never wait on this gate
    }
  });

  it("hold released when enter fails", async () => {
    const engine = await boot();
    const failure = new Error("onEnter rejects");
    const A = defineScene("A", () => {});
    const B = defineScene("B", () => {
      onEnter(() => {
        throw failure;
      });
    });
    await startScenes(engine, manifestOf(A, B), "A");

    const rejected = await rejectionOf(navigatorOf(engine).replace("B"));
    expect([rejected === failure, [...engine.time.simulationHoldReasons]]).toEqual([true, []]);
  });

  it("hooks order", async () => {
    const engine = await boot();
    await startScenes(engine, manifestOf(...plainScenes("A", "B")), "A");
    const order: string[] = [];
    engine.hooks.hook("scene:beforeLeave", (name) => void order.push(`beforeLeave:${name}`));
    engine.hooks.hook("scene:leave", (name) => void order.push(`leave:${name}`));
    engine.hooks.hook(
      "scene:enter",
      (name, params) => void order.push(`enter:${name}:${params?.level}`),
    );

    await navigatorOf(engine).replace("B", { level: 3 });
    expect(order).toEqual(["beforeLeave:A", "leave:A", "enter:B:3"]);
  });

  it("a failed leave is reported, exits once and the move goes on", async () => {
    const engine = await boot();
    const failure = new Error("cleanup rejects");
    const bus: (string | undefined)[][] = [];
    engine.errors.on((event) =>
      bus.push([event.code, event.message, event.source, event.context?.hook]),
    );
    let exits = 0;
    const A = defineScene("A", () => {
      useSystem(defineSystem("ReplaceLow", () => {})());
      useSystem(defineSystem("ReplaceHeld", () => {})());
      onCleanup(() => {
        throw failure;
      });
      onExit(() => {
        exits++;
      });
    });
    await startScenes(engine, manifestOf(A, ...plainScenes("B")), "A");
    // Another plugin needs ReplaceHeld, so `unuse("ReplaceHeld")` rejects with PLUGIN_IN_USE.
    await engine.use({
      name: "ReplaceDependent",
      requires: { plugins: ["ReplaceHeld"] },
      setup() {},
    });
    const navigator = navigatorOf(engine);

    const result = await rejectionOf(navigator.replace("B"));
    const installed = engine.getStats().plugins;

    expect({
      result,
      current: navigator.current,
      holds: [...engine.time.simulationHoldReasons],
      exits,
      bus: bus,
    }).toEqual({
      result: { ok: true, scene: "B", from: "A" },
      current: "B",
      holds: [],
      exits: 1,
      bus: [[CoreErrorCodes.PLUGIN_RUNTIME_ERROR, "cleanup rejects", "scene:A", "scene:leave"]],
    });
    expect([installed.includes("ReplaceLow"), installed.includes("ReplaceHeld")]).toEqual([
      false,
      true,
    ]);
  });

  it("push of a plain scene enters it, back returns and entries lists the base", async () => {
    const engine = await boot();
    await startScenes(engine, manifestOf(...plainScenes("A", "B")), "A");
    const navigator = navigatorOf(engine);

    const pushed = await navigator.push("B");
    const back = await navigator.back();
    const closed = await navigator.close("B");

    expect({
      pushed,
      back,
      closed,
      entries: navigator.entries,
      kept: navigator.kept,
    }).toMatchObject({
      pushed: { ok: true, scene: "B", from: "A" },
      back: { ok: true, scene: "A", from: "B" },
      closed: { ok: false, reason: "not-open" },
      entries: [{ name: "A", kind: "scene", state: "active", options: {} }],
      kept: 0,
    });
  });
});
