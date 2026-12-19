/** @file `sleeping` lists the names of the scenes asleep (`keepAlive`), oldest first. Real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { SceneStackEntry } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene } from "../../src/scene-entry.js";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const keepAlive = (name: string) => defineScene(name, () => {}, { keepAlive: true });

/** An engine on `Town` (keepAlive) with the scenes `more` and the plain scenes `plain`. */
async function townWith(more: ReturnType<typeof keepAlive>[], plain: string[]) {
  const engine = await boot();
  await startScenes(
    engine,
    manifestOf(keepAlive("Town"), ...more, ...plainScenes(...plain)),
    "Town",
  );
  return { engine, navigator: navigatorOf(engine) };
}

describe("sleeping", () => {
  it("push from a keepAlive scene lists it in sleeping", async () => {
    const { navigator } = await townWith([], ["House"]);

    await navigator.push("House");

    expect({ sleeping: navigator.sleeping, kept: navigator.kept }).toEqual({
      sleeping: ["Town"],
      kept: 1,
    });
  });

  it("back empties sleeping", async () => {
    const { navigator } = await townWith([], ["House"]);
    await navigator.push("House");

    await navigator.back();

    expect({ sleeping: navigator.sleeping, kept: navigator.kept }).toEqual({
      sleeping: [],
      kept: 0,
    });
  });

  it("clearHistory replace empties sleeping", async () => {
    const { navigator } = await townWith([], ["House", "Title"]);
    await navigator.push("House");

    await navigator.replace("Title", undefined, { clearHistory: true });

    expect({ sleeping: navigator.sleeping, kept: navigator.kept }).toEqual({
      sleeping: [],
      kept: 0,
    });
  });

  it("plain replace keeps the sleeping town", async () => {
    const { navigator } = await townWith([], ["House", "Title"]);
    await navigator.push("House");

    await navigator.replace("Title");

    expect(navigator.sleeping).toEqual(["Town"]);
  });

  it("no keepAlive scene gives the same frozen empty array", async () => {
    const engine = await boot();
    await startScenes(engine, manifestOf(...plainScenes("Town", "House")), "Town");
    const navigator = navigatorOf(engine);
    await navigator.push("House");

    const first = navigator.sleeping;
    const second = navigator.sleeping;

    expect({ first, same: first === second, frozen: Object.isFrozen(first) }).toEqual({
      first: [],
      same: true,
      frozen: true,
    });
  });

  it("two kept scenes are listed oldest first", async () => {
    const { navigator } = await townWith([keepAlive("Shop")], ["House"]);

    await navigator.push("Shop");
    await navigator.push("House");

    expect({ sleeping: navigator.sleeping, kept: navigator.kept }).toEqual({
      sleeping: ["Town", "Shop"],
      kept: 2,
    });
  });

  it("a fifth sleeper drops the oldest name", async () => {
    const rooms = ["Room0", "Room1", "Room2", "Room3"];
    const { navigator } = await townWith(rooms.map(keepAlive), ["House"]);

    for (const room of rooms) await navigator.push(room);
    await navigator.push("House");

    expect({
      sleeping: navigator.sleeping,
      kept: navigator.kept,
      length: navigator.sleeping.length,
    }).toEqual({ sleeping: ["Room0", "Room1", "Room2", "Room3"], kept: 4, length: 4 });
  });

  it("a failed replace keeps the list and a failed push empties it", async () => {
    const boom = defineScene("Boom", () => {
      throw new Error("setup failed");
    });
    const engine = await boot();
    await startScenes(engine, manifestOf(keepAlive("Town"), boom, ...plainScenes("House")), "Town");
    const navigator = navigatorOf(engine);
    await navigator.push("House");

    await rejectionOf(navigator.replace("Boom"));
    const afterReplace = navigator.sleeping;
    await navigator.back();
    await rejectionOf(navigator.push("Boom"));

    expect({ afterReplace, afterPush: navigator.sleeping }).toEqual({
      afterReplace: ["Town"],
      afterPush: [],
    });
  });

  it("two engines list their own and stop empties one", async () => {
    const a = await townWith([], ["House"]);
    const b = await townWith([keepAlive("Shop")], ["House"]);
    await a.navigator.push("House");
    await b.navigator.push("Shop");
    await b.navigator.push("House");
    const before = { a: a.navigator.sleeping, b: b.navigator.sleeping };

    await a.engine.stop();

    expect({
      before,
      stoppedA: { sleeping: a.navigator.sleeping, kept: a.navigator.kept },
      b: b.navigator.sleeping,
    }).toEqual({
      before: { a: ["Town"], b: ["Town", "Shop"] },
      stoppedA: { sleeping: [], kept: 0 },
      b: ["Town", "Shop"],
    });
  });

  it("sleeping names stay out of entries and stack", async () => {
    const { engine, navigator } = await townWith([], ["House"]);
    const payloads: { stack: readonly string[]; entries: readonly SceneStackEntry[] }[] = [];
    engine.hooks.hook("scene:stack", (stack, entries) => void payloads.push({ stack, entries }));

    await navigator.push("House");

    const names = [
      ...navigator.entries.map((entry) => entry.name),
      ...payloads.flatMap(({ stack, entries }) => [...stack, ...entries.map((e) => e.name)]),
    ];
    expect({ sleeping: navigator.sleeping, names: names.includes("Town") }).toEqual({
      sleeping: ["Town"],
      names: false,
    });
  });
});
