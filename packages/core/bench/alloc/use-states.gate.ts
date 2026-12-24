import { expect, test } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type * as StatesModule from "../../src/actor/runtime/use-states";
import { defineComponent, Types } from "../../src/schema";
import { onUpdate } from "../../src/system/index";
import { createRealEngine } from "../../tests/integration-wasm/harness";
import { measureAllocations } from "./measure";

const ACTORS = 400;
const FRAMES = 30;
const REPEATS = 15;
const STEP = 1 / 60;

type UseStates = typeof StatesModule.useStates;
type Loaded = Partial<typeof StatesModule>;

/** `useStates` by a path the compiler does not follow: a missing module fails an assertion. */
async function loadUseStates(): Promise<UseStates> {
  const path: string = "../../src/actor/runtime/use-states.js";
  const loaded: Loaded = await import(/* @vite-ignore */ path).catch(() => ({}));
  expect(loaded.useStates, "use-states.ts exports useStates()").toBeTypeOf("function");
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
