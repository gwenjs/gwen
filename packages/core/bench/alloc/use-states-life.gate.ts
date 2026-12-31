import { setFlagsFromString } from "node:v8";
import { uncheckedAt } from "@gwenjs/kit";
import { expect, test } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { onDisable } from "../../src/actor/runtime/lifecycle";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { useStates } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

// No optimised code: the numbers are exact and the same on each machine, and an allocation that
// the optimiser would remove still counts. This file has its own fork: no other gate sees it.
setFlagsFromString("--no-turbofan");

const REPEATS = 25;
const STEP = 1 / 60;
/** One sample: this many acquires, as many releases, and one frame. */
const LIVES = 5_000;
/**
 * Highest accepted heap bytes per acquire and release that one `useStates` adds to a pooled actor:
 * the actor with it, less the same actor without, each net of an empty frame. Real `light` WASM,
 * dev, Mac (arm64, Node 22.23.2) and Linux (arm64, Node 22.24.0), the same on both: 1888.3 B, and
 * 1968.1 B when `claim` makes a context at each call. One empty array more in `enter`: 1920.1 B.
 */
const MAX_STATES_BYTES = 1900;

// The measured `enter` registers nothing. The last actor shows that what an `enter` does register
// ends with its state: its `onDisable` stays silent
test("an acquire and a release of a pooled useStates actor allocate no more", async () => {
  const handle = await createRealEngine({ variant: "light", maxEntities: 16_384 });
  try {
    const { engine } = handle;
    await handle.advance(0, STEP);
    const Body = defineComponent({ name: "StatesLifeGateBody", schema: { x: Types.f32 } });
    const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);

    /** The median bytes of one `run` over its GC-free samples, at least 3. */
    const medianBytes = async (run: () => Promise<void>): Promise<number> => {
      const samples: number[] = [];
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        const report = await measureAllocations(run, { warmup: 3, ops: LIVES });
        if (report.gcCount === 0) samples.push(report.bytesPerOp);
      }
      expect(samples.length).toBeGreaterThanOrEqual(3);
      const sorted = samples.sort((a, b) => a - b);
      return sorted[sorted.length >> 1] ?? Number.NaN;
    };

    /** The bytes of one acquire and release of a pooled actor of `factory`, less an empty frame. */
    const bytesPerLife = async (name: string, factory: () => void): Promise<number> => {
      const Actor = defineActor(name, prefab, factory);
      await engine.use(Actor._plugin);
      // Twice the lives: under 80 %, no warning is written during a sample.
      const Pool = defineActorPool(Actor, { size: 2 * LIVES });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const held: EntityId[] = [];
      const lives = async (): Promise<void> => {
        for (let i = 0; i < LIVES; i += 1) held[i] = pool.acquire();
        for (let i = 0; i < LIVES; i += 1) pool.release(uncheckedAt(held, i));
        await handle.advance(1, STEP);
      };
      await lives();
      await lives();
      const bytes = await medianBytes(lives);
      return bytes - (await medianBytes(() => handle.advance(1, STEP)));
    };

    let entered = 0;
    const plain = await bytesPerLife("StatesLifeGatePlain", () => {});
    const states = await bytesPerLife("StatesLifeGate", () => {
      useStates("a", { a: { enter: () => void (entered += 1) }, b: {} });
    });
    const gap = states - plain;
    console.info(`useStates life: ${gap} bytes more than ${plain} per acquire and release`);
    // One entry for each life: the two that warm, then 3 warmups and 1 sample in each repeat.
    expect(entered).toBe(LIVES * (2 + REPEATS * 4));

    let ended = 0;
    let go = (): void => {};
    const Listener = defineActor("StatesLifeGateListener", prefab, () => {
      const machine = useStates("a", {
        a: { enter: () => onDisable(() => void (ended += 1)) },
        b: {},
      });
      go = () => machine.go("b");
    });
    await engine.use(Listener._plugin);
    const Listeners = defineActorPool(Listener, { size: 1 });
    await engine.use(Listeners.plugin);
    const listeners = engine.run(() => useActorPool(Listeners));
    const id = listeners.acquire();
    go();
    listeners.release(id);
    await handle.advance(1, STEP);

    expect(ended, "the onDisable of an ended state").toBe(0);
    expect(gap, `${gap} B more per acquire and release`).toBeLessThanOrEqual(MAX_STATES_BYTES);
  } finally {
    await handle.dispose();
  }
}, 300_000);
