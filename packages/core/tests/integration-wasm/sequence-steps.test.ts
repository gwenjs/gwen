/** A sequence and a factory `useTimer` end with their actor. Real wasm, public API. */
import { describe, expect, it } from "vitest";

import { TweenPlugin } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onStart,
  useActor,
  useActorPool,
} from "../../src/actor/index";
import { useTimer } from "../../src/system/index";
import type { TimerHandle } from "../../src/system/index";
import { useSequence } from "../../src/tween/index";
import type { SequenceHandle } from "../../src/tween/runtime/tween-types";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const SLOTS = 4;
const prefab = definePrefab([]);

interface Rig {
  readonly engine: GwenEngine;
  /** `label@frame` of each `note`, in order. */
  readonly log: string[];
  note(label: string): void;
  advance(frames: number): Promise<void>;
  /** Slots of the tween pool nobody holds. */
  free(): number;
}

async function withRig(body: (rig: Rig) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    await engine.use(TweenPlugin({ poolSize: SLOTS, poolPolicy: { onExhausted: "drop" } }));
    await handle.advance(0, STEP);
    const log: string[] = [];
    let frame = 0;
    await body({
      engine,
      log,
      note: (label) => void log.push(`${label}@${frame}`),
      async advance(frames) {
        for (let i = 0; i < frames; i++) {
          frame++;
          await handle.advance(1, STEP);
        }
      },
      free() {
        const manager = engine.inject("tween:manager");
        const claimed = [];
        for (;;) {
          const slot = manager.claim<number>({ duration: 1 });
          if (slot === null) break;
          claimed.push(slot);
        }
        for (const slot of claimed) manager.release(slot);
        return claimed.length;
      },
    });
  } finally {
    await handle.dispose();
  }
}

/** A factory sequence that waits 1 s, played on start. */
function waiting(done: () => void): SequenceHandle {
  const sequence = useSequence([{ wait: 1 }]);
  sequence.onComplete(done);
  onStart(() => sequence.play());
  return sequence;
}

describe("useSequence and useTimer in an actor", () => {
  it("ended actor", () =>
    withRig(async ({ engine, log, note, advance, free }) => {
      const slots: number[] = [];
      for (const way of ["despawn", "destroyEntity"] as const) {
        const made: SequenceHandle[] = [];
        const Actor = defineActor(prefab, () => void made.push(waiting(() => note(way))));
        await engine.use(Actor._plugin);
        const actors = engine.run(() => useActor(Actor));
        const id = actors.spawn();
        await advance(30);
        if (way === "despawn") actors.despawn(id);
        else engine.destroyEntity(id);
        slots.push(free());
        made[0]?.play();
        slots.push(free());
        await advance(70);
      }
      expect([log, slots]).toEqual([[], [SLOTS, SLOTS, SLOTS, SLOTS]]);
    }));

  it("released actor", () =>
    withRig(async ({ engine, log, note, advance, free }) => {
      const made: SequenceHandle[] = [];
      const Actor = defineActor(prefab, () => void made.push(waiting(() => note("done"))));
      await engine.use(Actor._plugin);
      const Pool = defineActorPool(Actor, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const id = pool.acquire();
      await advance(30);
      pool.release(id);
      await advance(1);
      const released = free();
      pool.acquire();
      await advance(90);
      const silent = [...log];
      made[0]?.play();
      await advance(60);
      expect([released, silent, log]).toEqual([SLOTS, [], ["done@181"]]);
    }));

  it("released timers", () =>
    withRig(async ({ engine, advance }) => {
      const lives: { fired: number; sequences: number; timers: TimerHandle[] }[] = [];
      const Actor = defineActor(prefab, () => {
        const life = { fired: 0, sequences: 0, timers: [] as TimerHandle[] };
        const fire = () => void life.fired++;
        life.timers.push(useTimer(1, fire), useTimer(0.25, fire, { repeat: true }));
        waiting(() => void life.sequences++);
        lives.push(life);
      });
      await engine.use(Actor._plugin);
      const Pool = defineActorPool(Actor, { size: 2 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const first = pool.acquire();
      pool.acquire();
      await advance(6);
      pool.release(first);
      await advance(1);
      const done = lives.map((life) => life.timers.map((timer) => timer.done));
      pool.acquire();
      await advance(90);
      const ran = lives.map((life) => [life.fired, life.sequences]);
      expect([done, ran]).toEqual([
        [
          [true, true],
          [false, false],
        ],
        [
          [0, 0],
          [7, 1],
        ],
      ]);
    }));
});
