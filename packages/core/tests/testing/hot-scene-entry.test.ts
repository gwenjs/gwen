/** @file `hotReplaceScene` is public on `@gwenjs/core/testing`: a test swaps a scene on real WASM. */

import { describe, expect, it } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor.js";
import { definePrefab } from "../../src/actor/runtime/define-prefab.js";
import { useActor } from "../../src/actor/runtime/use-actor.js";
import { onCleanup } from "../../src/cleanup-context.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import { defineComponent, Types } from "../../src/schema.js";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system.js";
import * as testing from "../../src/testing.js";

/** Run the scene `name`, saved with 1 actor, on `handle`. `next` is the save that spawns 2. */
async function runArena(handle: testing.RealEngineHandle, name: string) {
  const Hp = defineComponent({ name: `${name}Hp`, schema: { hp: Types.f32 } });
  const Thing = defineActor(
    `${name}Thing`,
    definePrefab([{ def: Hp, defaults: { hp: 1 } }]),
    () => ({}),
  );
  const log: string[] = [];
  const ticks = { old: 0, next: 0 };
  const save = (version: "old" | "next", actors: number) =>
    defineScene(name, () => {
      log.push(`factory ${version}`);
      const things = useActor(Thing);
      useSystem(
        defineSystem(`${name}Tick`, () => {
          onUpdate(() => void (ticks[version] += 1));
        })(),
      );
      onCleanup(() => void log.push(`cleanup ${version}`));
      onEnter(() => {
        for (let i = 0; i < actors; i += 1) things.spawn();
      });
    });
  const old = save("old", 1);
  const next = save("next", 2);
  await handle.advance(1, 1 / 60);
  await handle.engine.use(Thing._plugin);
  await testing.startScenes(handle.engine, (registry) => registry.register(old), name);
  await handle.advance(3, 1 / 60);
  return { Thing, log, ticks, old, next };
}

describe.runIf(__GWEN_DEV__)("hotReplaceScene from the testing entry", () => {
  it("a scene swapped through the testing entry runs the new factory and drops what the old one left", async () => {
    expect(typeof testing.hotReplaceScene).toBe("function");
    const handle = await testing.createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const { Thing, log, ticks, old, next } = await runArena(handle, "HotEntryArena");
      const before = { live: Thing._instances.size, ticks: { ...ticks } };

      const report = await testing.hotReplaceScene(old, next);
      await handle.advance(3, 1 / 60);

      expect({
        before,
        report,
        live: Thing._instances.size,
        log: [...log].sort(),
        ticks,
      }).toEqual({
        before: { live: 1, ticks: { old: 3, next: 0 } },
        report: { status: "applied", kind: "scene", name: "HotEntryArena", count: 1 },
        live: 2,
        log: ["cleanup old", "factory next", "factory old"],
        ticks: { old: 3, next: 3 },
      });
    } finally {
      await handle.dispose();
    }
  });
});

describe.runIf(!__GWEN_DEV__)("hotReplaceScene from the testing entry in production", () => {
  it("the testing entry swaps no scene in a production build", async () => {
    expect(typeof testing.hotReplaceScene).toBe("function");
    const handle = await testing.createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const { Thing, log, ticks, old, next } = await runArena(handle, "HotEntryProdArena");
      const actors = [...Thing._instances.keys()];

      const report = await testing.hotReplaceScene(old, next);
      await handle.advance(3, 1 / 60);

      expect({ report, actors: [...Thing._instances.keys()], log, ticks }).toEqual({
        report: { status: "applied", kind: "scene", name: "HotEntryProdArena", count: 0 },
        actors,
        log: ["factory old"],
        ticks: { old: 6, next: 0 },
      });
      expect(actors).toHaveLength(1);
    } finally {
      await handle.dispose();
    }
  });
});
