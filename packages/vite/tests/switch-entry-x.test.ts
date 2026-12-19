/** Tests @gwenjs/vite: the real generated entry starts scenes on the new runtime, on real engines. */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { navigatorOf, runEntry, stopEntries } from "./switch-entry-harness.js";

afterEach(stopEntries);

/** Advance `count` frames of 1/60 s. */
async function frames(engine: GwenEngine, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) await engine.advance(1 / 60);
}

/** A scene whose one system pushes to `count` on each update. */
function counted(name: string, count: number[], options: Parameters<typeof defineScene>[2] = {}) {
  const Counter = defineSystem(`Switch${name}Counter`, () => {
    onUpdate(() => void count.push(0));
  });
  return defineScene(name, () => void useSystem(Counter()), options);
}

describe("the generated entry runs scenes on the new runtime", () => {
  it("X01 a modal pause freezes the game while the menu updates, open close open", async () => {
    const game: number[] = [];
    const menu: number[] = [];
    const scenes = [counted("Game", game), counted("Menu", menu, { overlay: "modal" })];
    const engine = await runEntry(scenes, "Game");
    const navigator = navigatorOf(engine);
    const round = async (): Promise<{ game: number; menu: number }> => {
      const from = { game: game.length, menu: menu.length };
      await navigator.push("Menu");
      await frames(engine, 3);
      const open = { game: game.length - from.game, menu: menu.length - from.menu };
      await navigator.back();
      return open;
    };
    const first = await round();
    await frames(engine, 2);
    const second = await round();

    expect({ first, second }).toEqual({
      first: { game: 0, menu: 3 },
      second: { game: 0, menu: 3 },
    });
  });

  it("X02 two replace in one step give one entry and a superseded first result", async () => {
    const entered: string[] = [];
    const logged = (name: string) =>
      defineScene(name, () => {
        onEnter(() => {
          entered.push(name);
        });
      });
    const engine = await runEntry([logged("Main"), logged("B"), logged("C")], "Main");
    const navigator = navigatorOf(engine);

    const together = await Promise.all([navigator.replace("B"), navigator.replace("C")]);
    const again = await navigator.replace("B");

    expect({ together, entered, again }).toEqual({
      together: [
        { ok: false, reason: "superseded" },
        { ok: true, scene: "C", from: "Main" },
      ],
      entered: ["Main", "C", "B"],
      again: { ok: true, scene: "B", from: "C" },
    });
  });

  it("X03 back wakes the same keepAlive instance, two engines sleep one scene each", async () => {
    const ticks: number[] = [];
    let instances = 0;
    const Counter = defineSystem("SwitchTownCounter", () => {
      onUpdate(() => void ticks.push(0));
    });
    const Town = defineScene(
      "Town",
      () => {
        instances++;
        useSystem(Counter());
      },
      { keepAlive: true },
    );
    const House = defineScene("House", () => {});
    const first = await runEntry([Town, House], "Town");
    const second = await runEntry([Town, House], "Town");
    const one = navigatorOf(first);
    const two = navigatorOf(second);

    await one.push("House");
    await two.push("House");
    const before = ticks.length;
    await frames(first, 3);
    await frames(second, 3);
    const asleep = { kept: [one.kept, two.kept], ticks: ticks.length - before };
    await one.back();
    await two.back();
    const awake = ticks.length;
    await frames(first, 2);

    expect({
      asleep,
      woken: { kept: [one.kept, two.kept], instances, ticks: ticks.length - awake },
      current: [one.current, two.current],
    }).toEqual({
      asleep: { kept: [1, 1], ticks: 0 },
      woken: { kept: [0, 0], instances: 2, ticks: 2 },
      current: ["Town", "Town"],
    });
  });
});
