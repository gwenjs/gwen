import { uncheckedAt } from "@gwenjs/kit";
import { expect, test } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { onDisable } from "../../src/actor/runtime/lifecycle";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type * as StatesModule from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import { onUpdate } from "../../src/system/index";
import type { EntityId } from "../../src/types/entity";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

const ACTORS = 400;
const FRAMES = 30;
const REPEATS = 15;
const STEP = 1 / 60;
/** One sample: this many acquires, as many releases, and one frame. */
const LIVES = 5_000;
/**
 * Highest accepted heap bytes per acquire and release of a pooled `useStates` actor, net of the
 * empty frame. Measured on Node 22, real `light` WASM, dev: 2552.2 to 2564.3 B over 22 runs. One
 * empty array more in `enter` adds 32 B.
 */
const MAX_LIFE_BYTES = 2576;

type UseStates = typeof StatesModule.useStates;
type Loaded = Partial<typeof StatesModule>;

/** `useStates` by a path the compiler does not follow: a missing module fails an assertion. */
async function loadUseStates(): Promise<UseStates> {
  const path: string = "../../src/actor/index.js";
  const loaded: Loaded = await import(/* @vite-ignore */ path).catch(() => ({}));
  expect(loaded.useStates, "the actor entry exports useStates()").toBeTypeOf("function");
  if (loaded.useStates === undefined) throw new Error("no useStates()");
  return loaded.useStates;
}

/** The median bytes of one frame of `ACTORS` actors of `factory`, over GC-free windows. */
async function bytesPerFrame(name: string, factory: () => void): Promise<number> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 4096 });
  try {
    const { engine } = handle;
    const Body = defineComponent({ name: `${name}Body`, schema: { x: Types.f32 } });
    const Actor = defineActor(name, definePrefab([{ def: Body, defaults: { x: 0 } }]), factory);
    await engine.use(Actor._plugin);
    for (let i = 0; i < ACTORS; i++) engine.run(() => Actor._plugin.spawn());
    const window = async (): Promise<void> => {
      for (let frame = 0; frame < FRAMES; frame++) await engine.advance(STEP);
    };
    await handle.advance(120, STEP);
    const samples: number[] = [];
    for (let repeat = 0; repeat < REPEATS; repeat++) {
      const report = await measureAllocations(window, { warmup: 0, ops: FRAMES });
      if (report.gcCount === 0) samples.push(report.bytesPerOp);
    }
    expect(samples.length).toBeGreaterThanOrEqual(3);
    const sorted = samples.sort((a, b) => a - b);
    return sorted[sorted.length >> 1] ?? Number.NaN;
  } finally {
    await handle.dispose();
  }
}

// The same actors with one `onUpdate` each are the limit: the machine adds nothing to a frame.
// One byte per actor is the noise kept; one object per actor and frame would be 16 or more.
test("no go allocates nothing", async () => {
  const useStates = await loadUseStates();
  let updates = 0;
  const update = (): void => void (updates += 1);

  const plain = await bytesPerFrame("StatesGatePlain", () => onUpdate(update));
  const plainUpdates = updates;
  updates = 0;
  const states = await bytesPerFrame(
    "StatesGate",
    () => void useStates("a", { a: { update }, b: {} }),
  );

  expect(updates).toBe(plainUpdates);
  expect(states, `useStates ${states} B per frame, onUpdate ${plain} B`).toBeLessThanOrEqual(
    plain + ACTORS,
  );
}, 300_000);

/** The median bytes of one `run` over its GC-free windows, at least 3. */
async function medianBytes(run: () => Promise<void>, ops: number): Promise<number> {
  const samples: number[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    const report = await measureAllocations(run, { warmup: 3, ops });
    if (report.gcCount === 0) samples.push(report.bytesPerOp);
  }
  expect(samples.length).toBeGreaterThanOrEqual(3);
  const sorted = samples.sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? Number.NaN;
}

// The measured `enter` registers nothing. The second actor shows that what an `enter` does register
// ends with its state: its `onDisable` stays silent
test("an acquire and a release of a pooled useStates actor allocate no more", async () => {
  const useStates = await loadUseStates();
  const handle = await createRealEngine({ variant: "light", maxEntities: 16_384 });
  try {
    const { engine } = handle;
    await handle.advance(0, STEP);
    const Body = defineComponent({ name: "StatesLifeGateBody", schema: { x: Types.f32 } });
    const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
    let entered = 0;
    const Actor = defineActor("StatesLifeGate", prefab, () => {
      useStates("a", { a: { enter: () => void (entered += 1) }, b: {} });
    });
    await engine.use(Actor._plugin);
    const Pool = defineActorPool(Actor, { size: LIVES });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const held: EntityId[] = [];
    const lives = async (): Promise<void> => {
      for (let i = 0; i < LIVES; i += 1) held[i] = pool.acquire();
      for (let i = 0; i < LIVES; i += 1) pool.release(uncheckedAt(held, i));
      await handle.advance(1, STEP);
    };
    await lives();
    entered = 0;
    await lives();
    expect(entered).toBe(LIVES);
    const empty = await medianBytes(() => handle.advance(1, STEP), LIVES);
    const bytes = (await medianBytes(lives, LIVES)) - empty;
    console.info(`useStates life: ${bytes} bytes per acquire and release`);

    let ended = 0;
    let go = (): void => {};
    const Listener = defineActor("StatesLifeGateListener", prefab, () => {
      const states = useStates("a", {
        a: { enter: () => onDisable(() => void (ended += 1)) },
        b: {},
      });
      go = () => states.go("b");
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
    expect(bytes, `${bytes} B per acquire and release`).toBeLessThanOrEqual(MAX_LIFE_BYTES);
  } finally {
    await handle.dispose();
  }
}, 300_000);
