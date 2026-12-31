/** `onContact` and `onContactEnd` made in the `enter` of a pooled `useStates` actor. Real WASM. */
import { setFlagsFromString } from "node:v8";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "#gwen/actor";
import { useEntityId, useStates } from "#gwen/actor";
import { createRealEngine, measureAllocations } from "@gwenjs/core/testing";
import { uncheckedAt } from "@gwenjs/kit";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { expect, test } from "vitest";
import "../../src/augment";
import { onContact, onContactEnd } from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";

// No optimised code: the numbers are exact, and an allocation that the optimiser would remove
// still counts. This file has its own fork: no other gate sees it.
setFlagsFromString("--no-turbofan");

const STEP = 1 / 60;
/** One component: the pool marks a released slot dormant on it. */
const Body = defineComponent({ name: "ContactStateGateBody", schema: { x: Types.f32 } });
/** One life: as many acquires, as many releases and one frame. */
const ACTORS = 500;
/** GC-free samples are kept out of this many, after one that is discarded. */
const REPEATS = 15;
/** The lives of a pool slot at which the measured one is taken. */
const LIVES = [6, 14, 30];
/**
 * Highest accepted gap between the bytes of two of {@link LIVES}. Measured spread: 0.06 B here and
 * 0.19 B with four callbacks more. A list that grows by one slot at each life gives 192 B.
 */
const TOLERANCE = 8;
/**
 * Highest accepted heap bytes per acquire and release that one `onContact` and one `onContactEnd`
 * in `enter` add over an empty one. Real `physics2d` WASM, dev, Mac (arm64, Node 22.23.2): 1301.6 B
 * at each of {@link LIVES}, and 2141.8 B with the four callbacks. One `onDisable` or `onEnable` of
 * one of the two, put back, costs 360 B; the second one adds 160 B. The room is less than both.
 */
const MAX_CONTACT_BYTES = 1400;

const started = (): void => {};
const ended = (): void => {};
const listen = (): void => {
  onContact(started);
  onContactEnd(ended);
};
const nothing = (): void => {};

/**
 * Heap bytes of one acquire and release of the life `lives` of a slot, on a fresh engine, actor
 * and pool. `undefined` when a GC ran.
 */
async function sample(lives: number, inEnter: () => void): Promise<number | undefined> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 4 * ACTORS });
  try {
    const { engine } = handle;
    await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 }, pixelsPerMeter: 1 }));
    await handle.advance(0, STEP);
    /** The entries of the state, by slot of the entity. */
    const entries = new Uint16Array(4 * ACTORS);
    const Actor = defineActor(
      "contact-state-gate",
      definePrefab([{ def: Body, defaults: { x: 0 } }]),
      () => {
        const at = entityIndex(useEntityId());
        const enter = (): void => {
          entries[at] = (entries[at] ?? 0) + 1;
          inEnter();
        };
        useStates("a", { a: { enter } });
      },
    );
    await engine.use(Actor._plugin);
    // Twice the actors: under 80 %, no warning is written during a sample.
    const Pool = defineActorPool(Actor, { size: 2 * ACTORS });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const held: EntityId[] = [];
    const life = async (): Promise<void> => {
      for (let i = 0; i < ACTORS; i += 1) held[i] = pool.acquire();
      for (let i = 0; i < ACTORS; i += 1) pool.release(uncheckedAt(held, i));
      await handle.advance(1, STEP);
    };
    const report = await measureAllocations(life, { warmup: lives - 1, ops: ACTORS });
    // Each slot that ran has entered the state once in each of its lives.
    const used = entries.filter((count) => count !== 0);
    expect([used.length, used.every((count) => count === lives)]).toEqual([ACTORS, true]);
    return report.gcCount === 0 ? report.bytesPerOp : undefined;
  } finally {
    await handle.dispose();
  }
}

/** The median of the GC-free samples, at least 3. */
async function medianBytes(lives: number, inEnter: () => void): Promise<number> {
  await sample(lives, inEnter);
  const clean: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    const bytes = await sample(lives, inEnter);
    if (bytes !== undefined) clean.push(bytes);
  }
  expect(clean.length).toBeGreaterThanOrEqual(3);
  clean.sort((a, b) => a - b);
  return clean[clean.length >> 1] ?? Number.NaN;
}

test("a contact made in enter costs the same at each life and holds no callback", async () => {
  /** What the two contacts add to an empty `enter`, at each of {@link LIVES}. */
  const added: number[] = [];
  for (const lives of LIVES) {
    const listening = await medianBytes(lives, listen);
    const empty = await medianBytes(lives, nothing);
    console.info(`life ${lives}: ${listening - empty} B for the contacts, over ${empty} B`);
    added.push(listening - empty);
  }
  const spread = Math.max(...added) - Math.min(...added);
  expect(spread, `${added.join(", ")} B at lives ${LIVES.join(", ")}`).toBeLessThanOrEqual(
    TOLERANCE,
  );
  expect(Math.max(...added), `${added.join(", ")} B`).toBeLessThanOrEqual(MAX_CONTACT_BYTES);
}, 300_000);
