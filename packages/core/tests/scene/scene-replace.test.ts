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

  it("a failed leave clears current, exits once and uninstalls what it can", async () => {
    const engine = await boot();
    const failure = new Error("cleanup rejects");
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

    const rejected = await rejectionOf(navigator.replace("B"));
    const afterFailure = [navigator.current, [...engine.time.simulationHoldReasons]];
    const again = await navigator.replace("B");
    const installed = engine.getStats().plugins;

    expect({ sameError: rejected === failure, afterFailure, again, exits }).toEqual({
      sameError: true,
      afterFailure: [null, []],
      again: { ok: true, scene: "B", from: null },
      exits: 1,
    });
    expect([installed.includes("ReplaceLow"), installed.includes("ReplaceHeld")]).toEqual([
      false,
      true,
    ]);
  });

  it("push of a plain scene is denied and entries lists the base", async () => {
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
      pushed: { ok: false, reason: "denied", message: "push is not available yet" },
      back: { ok: false, reason: "empty-history" },
      closed: { ok: false, reason: "not-open" },
      entries: [{ name: "A", kind: "scene", state: "active", options: {} }],
      kept: 0,
    });
  });
});
