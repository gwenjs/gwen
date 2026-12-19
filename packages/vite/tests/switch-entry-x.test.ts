/**
 * Tests @gwenjs/vite
 * The generated entry starts scenes on the new runtime. Each test runs the real entry text on real engines
 * and reads what the game does: updates counted per scene, results of the navigator, sleeping scenes.
 */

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

/** A scene that counts the updates of its one system in `ticks[name]`. */
function counted(
  ticks: Record<string, number>,
  name: string,
  options: Parameters<typeof defineScene>[2] = {},
) {
  ticks[name] = 0;
  const Counter = defineSystem(`Switch${name}Counter`, () => {
    onUpdate(() => {
      ticks[name] = (ticks[name] ?? 0) + 1;
    });
  });
  return defineScene(
    name,
    () => {
      useSystem(Counter());
    },
    options,
  );
}

describe("the generated entry runs scenes on the new runtime", () => {
  it("X01 a modal pause freezes the game while the menu updates, open close open", async () => {
    const ticks: Record<string, number> = {};
    const Game = counted(ticks, "Game");
    const Menu = counted(ticks, "Menu", { overlay: "modal" });
    const engine = await runEntry([Game, Menu], "Game");
    const navigator = navigatorOf(engine);
    expect(navigator).toBeDefined();
    if (navigator === undefined) return;

    const round = async (): Promise<{ game: number; menu: number }> => {
      const before = { game: ticks["Game"], menu: ticks["Menu"] };
      await navigator.push("Menu");
      await frames(engine, 3);
      const open = { game: ticks["Game"], menu: ticks["Menu"] };
      await navigator.back();
      return {
        game: (open.game ?? 0) - (before.game ?? 0),
        menu: (open.menu ?? 0) - (before.menu ?? 0),
      };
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
    expect(navigator).toBeDefined();
    if (navigator === undefined) return;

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
    let ticks = 0;
    let instances = 0;
    const Counter = defineSystem("SwitchTownCounter", () => {
      onUpdate(() => {
        ticks++;
      });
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
    expect({ one: one !== undefined, two: two !== undefined }).toEqual({ one: true, two: true });
    if (one === undefined || two === undefined) return;

    await one.push("House");
    await two.push("House");
    const before = ticks;
    await frames(first, 3);
    await frames(second, 3);
    const asleep = { kept: [one.kept, two.kept], ticks: ticks - before };
    await one.back();
    await two.back();
    const awake = ticks;
    await frames(first, 2);

    expect({
      asleep,
      woken: { kept: [one.kept, two.kept], instances, ticks: ticks - awake },
      current: [one.current, two.current],
    }).toEqual({
      asleep: { kept: [1, 1], ticks: 0 },
      woken: { kept: [0, 0], instances: 2, ticks: 2 },
      current: ["Town", "Town"],
    });
  });
});
