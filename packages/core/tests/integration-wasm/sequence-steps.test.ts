/** A sequence and a factory `useTimer` end with their actor. Real wasm, public API. */
import { describe, expect, it } from "vitest";

import { startScenes, TweenPlugin } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/engine/types/engine";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onStart,
  useActor,
  useActorPool,
  useEntityId,
} from "../../src/actor/index";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { useTimer } from "../../src/system/index";
import type { TimerHandle } from "../../src/system/index";
import { useSequence } from "../../src/tween/index";
import { useTween } from "../../src/tween/index";
import type { SequenceHandle, SequenceStep } from "../../src/tween/runtime/tween-types";
import type { TweenPoolPolicy } from "../../src/tween/runtime/tween-pool";
import { createRealEngine } from "./harness.js";

const STEP = 1 / 60;
const SLOTS = 4;
const prefab = definePrefab([]);
const boom = new Error("boom");
const repeat = { repeat: true };

interface Rig {
  readonly engine: GwenEngine;
  /** `label@frame` of each `note`, in order. */
  readonly log: string[];
  note(label: string): void;
  advance(frames: number): Promise<void>;
  /** Slots of the tween pool nobody holds. */
  free(): number;
  /** A sequence with no actor, not started. Its `onComplete` notes `done`. */
  sequence(steps: SequenceStep[], done?: string, options?: { repeat: boolean }): SequenceHandle;
}

async function withRig(
  body: (rig: Rig) => Promise<void>,
  poolSize = SLOTS,
  onExhausted: TweenPoolPolicy["onExhausted"] = "drop",
): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    await engine.use(TweenPlugin({ poolSize, poolPolicy: { onExhausted } }));
    await handle.advance(0, STEP);
    const log: string[] = [];
    let frame = 0;
    const note = (label: string) => void log.push(`${label}@${frame}`);
    await body({
      engine,
      log,
      note,
      sequence(steps, done, options) {
        const made = engine.run(() => useSequence(steps, options));
        if (done !== undefined) made.onComplete(() => note(done));
        return made;
      },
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

/** `play()`, keeping what it throws, so a test fails on what the steps did. */
function start(sequence: SequenceHandle): unknown {
  try {
    sequence.play();
    return undefined;
  } catch (error) {
    return error;
  }
}

/** A tween of `0.49` s, 30 frames. */
function tweenOf(engine: GwenEngine, options: { loop?: boolean; yoyo?: boolean } = {}) {
  const tween = engine.run(() => useTween<number>({ duration: 0.49, ...options }));
  if (tween === null) throw new Error("no tween slot");
  return tween;
}

describe("useSequence steps", () => {
  it("function step frames", () =>
    withRig(async ({ log, note, advance, sequence }) => {
      sequence([() => note("never played")]);
      const made = sequence(
        [() => note("a"), { wait: 1 }, () => note("b"), { wait: 0.49 }],
        "done",
      );
      const before = [...log];
      start(made);
      await advance(100);
      expect([before, log]).toEqual([[], ["a@0", "b@60", "done@90"]]);
    }));

  it("restart mid wait", async () => {
    await withRig(async ({ engine, log, note, advance, free, sequence }) => {
      // Mid-tween too: the end of the old tween moves nothing on.
      const tween = tweenOf(engine);
      const tweened = sequence([{ wait: 0.49 }, { tween, from: 0, to: 1 }], "done");
      const restarted = sequence([{ wait: 1 }, () => note("b")]);
      const paused = sequence([{ wait: 1 }, () => note("never")]);
      [tweened, restarted, paused].forEach(start);
      await advance(30);
      start(restarted);
      paused.pause();
      // The tween keeps its slot: `restarted` holds one more.
      const held = SLOTS - free() - 1;
      await advance(15);
      start(tweened);
      await advance(90);
      expect([held, log]).toEqual([1, ["b@90", "done@105"]]);
    });
    // A finished run played again, or throwing, leaves its tween to go on.
    await withRig(async ({ engine, log, advance, sequence }) => {
      const tween = tweenOf(engine);
      const finished = sequence([{ wait: 0.49 }, { tween, from: 0, to: 1 }]);
      start(finished);
      await advance(70);
      start(sequence([{ tween, from: 0, to: 1 }], "running"));
      start(finished);
      await advance(40);
      const yoyo = tweenOf(engine, { yoyo: true });
      const thrower = sequence([{ tween: yoyo, from: 0, to: 1 }]);
      thrower.onComplete(() => {
        throw boom;
      });
      start(thrower);
      await advance(30);
      engine.reenable("gwen:tween");
      await advance(40);
      expect([log, yoyo.value]).toEqual([["running@100"], 0]);
    });
  });

  it("control from a step", async () => {
    for (const way of ["reset", "pause"] as const) {
      await withRig(async ({ log, note, advance, free, sequence }) => {
        const stopped: SequenceHandle = sequence([
          { wait: 0.49 },
          () => {
            note(way);
            stopped[way]();
          },
          () => note("never"),
          { wait: 1 },
        ]);
        start(stopped);
        start(sequence([{ wait: 1 }], "other"));
        await advance(30);
        const held = [SLOTS - free()];
        await advance(40);
        held.push(SLOTS - free());
        expect([log, held]).toEqual([
          [`${way}@30`, "other@60"],
          [1, 0],
        ]);
      });
    }

    await withRig(async ({ log, note, advance, sequence }) => {
      let again = true;
      const restarted: SequenceHandle = sequence([
        () => note("a"),
        { wait: 0.49 },
        () => {
          note("again");
          if (!again) return;
          again = false;
          restarted.play();
        },
        () => note("then"),
      ]);
      start(restarted);
      await advance(70);
      expect(log).toEqual(["a@0", "again@30", "a@30", "again@60", "then@60"]);
    });
  });

  it("control from onComplete", () =>
    withRig(async ({ log, note, advance, free, sequence }) => {
      let again = true;
      const restarted = sequence([() => note("a"), { wait: 0.49 }], "done");
      restarted.onComplete(() => {
        if (!again) return;
        again = false;
        restarted.play();
      });
      const paused = sequence([{ wait: 0.49 }, () => note("b")]);
      paused.onComplete(() => {
        paused.play();
        paused.pause();
      });
      [restarted, paused].forEach(start);
      await advance(30);
      const held = SLOTS - free();
      await advance(40);
      expect([held, log]).toEqual([1, ["a@0", "done@30", "a@30", "b@30", "done@60"]]);
    }));

  it("waits in a row", () =>
    withRig(async ({ log, advance, sequence }) => {
      start(sequence([{ wait: 1 }, { wait: 1 }], "done"));
      await advance(130);
      expect(log).toEqual(["done@120"]);
    }));

  it("tween replayed", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      const own = tweenOf(engine);
      const shared = tweenOf(engine);
      const made = sequence([
        { tween: shared, from: 0, to: 1 },
        { tween: shared, from: 1, to: 2 },
      ]);
      made.onComplete(() => note(`sequence ${String(shared.value)}`));
      own.play({ from: 0, to: 1 });
      own.onComplete(() => {
        note("first");
        own.play({ from: 0, to: 1 });
        own.onComplete(() => note("second"));
      });
      start(made);
      await advance(70);
      expect(log).toEqual(["first@30", "second@60", "sequence 2@60"]);
    }));

  it("later slot", () =>
    withRig(async ({ log, note, advance, sequence }) => {
      const long: SequenceHandle = sequence([{ wait: 10 }]);
      const short = sequence([
        { wait: 0.49 },
        () => long.reset(),
        { wait: 0.49 },
        () => note("end"),
      ]);
      // `short` claims first, so the slot `long` frees comes after it in the tick.
      [short, long].forEach(start);
      await advance(70);
      expect(log).toEqual(["end@60"]);
    }));

  it("two callbacks", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      const both = (tween: ReturnType<typeof tweenOf>, label: string) => {
        tween.onComplete(() => note(`${label} x`));
        tween.onComplete(() => note(`${label} y`));
      };
      const own = tweenOf(engine);
      own.play({ from: 0, to: 1 });
      own.onComplete(() => {
        own.play({ from: 0, to: 1 });
        both(own, "replayed");
      });
      // Each step takes the slot its wait has just freed, and the second one does not play it.
      start(
        sequence([
          { wait: 0.49 },
          () => {
            const claimed = tweenOf(engine);
            claimed.play({ from: 0, to: 1 });
            both(claimed, "claimed");
          },
        ]),
      );
      start(sequence([{ wait: 0.49 }, () => both(tweenOf(engine), "idle")]));
      await advance(70);
      expect(log).toEqual(["replayed x@60", "replayed y@60", "claimed x@60", "claimed y@60"]);
    }));

  it("pool grows in a tick", () =>
    withRig(
      async ({ engine, log, advance, sequence }) => {
        const codes: string[] = [];
        engine.errors.on((event) => void codes.push(event.code));
        const reused = sequence([{ wait: 0.49 }], "reused");
        const grown = sequence([{ wait: 0.49 }], "grown");
        start(sequence([{ wait: 0.49 }, () => void [reused, grown].forEach(start)]));
        start(sequence([{ wait: 1 }], "running"));
        await advance(70);
        expect([log, codes]).toEqual([["running@60", "reused@60", "grown@60"], []]);
      },
      2,
      "grow",
    ));

  it("one advance per step", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      const loop = tweenOf(engine, { loop: true });
      const yoyo = tweenOf(engine, { yoyo: true });
      start(sequence([{ tween: loop, from: 0, to: 1 }, () => note("fn")], "loop done"));
      start(sequence([{ tween: yoyo, from: 0, to: 1 }, { wait: 1 }], "yoyo done"));
      await advance(150);
      expect(log).toEqual(["fn@30", "loop done@30", "yoyo done@90"]);
    }));

  it("zero wait", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      const zero = sequence([() => note("a"), { wait: 0 }, () => note("b")]);
      const negative = sequence([{ wait: -1 }, () => note("c")]);
      [zero, negative].forEach(start);
      const atPlay = [...log];
      await advance(1);
      [zero, negative].forEach(start);
      const release = engine.time.holdSimulation("game");
      await advance(5);
      release();
      await advance(1);
      start(sequence([{ wait: 0.49 }, { wait: 0 }, () => note("chained")]));
      await advance(40);
      expect([atPlay, log]).toEqual([
        ["a@0"],
        ["a@0", "b@1", "c@1", "a@1", "b@7", "c@7", "chained@38"],
      ]);
    }));

  it("self restart", () =>
    withRig(async ({ engine, note, log, advance, free, sequence }) => {
      const calls = { step: 0, complete: 0 };
      const fromStep: SequenceHandle = sequence([
        () => {
          calls.step++;
          fromStep.play();
        },
        () => note("never"),
      ]);
      const fromComplete = sequence([]);
      fromComplete.onComplete(() => {
        calls.complete++;
        fromComplete.play();
      });
      [fromStep, fromComplete].forEach(start);
      const played = { ...calls };
      const release = engine.time.holdSimulation("game");
      await advance(5);
      const held = { ...calls };
      release();
      await advance(3);
      expect([played, held, calls, SLOTS - free(), log]).toEqual([
        { step: 1, complete: 1 },
        { step: 1, complete: 1 },
        { step: 4, complete: 4 },
        2,
        [],
      ]);
    }));

  it("throwing step", async () => {
    await withRig(async ({ log, note, advance, free, sequence }) => {
      let fail = true;
      const made: SequenceHandle = sequence([
        () => {
          if (!fail) return;
          // The restart holds a slot when the step throws.
          made.play();
          throw boom;
        },
        { wait: 0.49 },
        () => note("a"),
      ]);
      const thrown = start(made);
      const held = SLOTS - free();
      fail = false;
      start(made);
      await advance(40);
      expect([thrown, held, log]).toEqual([boom, 0, ["a@30"]]);
    });

    await withRig(async ({ engine, log, note, advance, free, sequence }) => {
      let fail = true;
      const events: unknown[] = [];
      engine.errors.on((event) => void events.push([event.code, event.error]));
      const made = sequence([
        { wait: 0.49 },
        () => {
          if (fail) throw boom;
        },
        () => note("b"),
      ]);
      start(made);
      await advance(30);
      const isolated = engine.isolated().map((target) => target.id);
      const held = SLOTS - free();
      engine.reenable("gwen:tween");
      fail = false;
      start(made);
      await advance(40);
      expect([events, isolated, held, log]).toEqual([
        [["CORE:PLUGIN_RUNTIME_ERROR", boom]],
        ["gwen:tween"],
        0,
        ["b@60"],
      ]);
    });
  });

  it("self end", () =>
    withRig(async ({ engine, log, note, advance, free }) => {
      for (const way of ["despawn", "destroyEntity"] as const) {
        let despawn = (): void => {};
        const Actor = defineActor(prefab, () => {
          const self = useEntityId();
          const made = useSequence([
            { wait: 0.49 },
            () => {
              note(way);
              if (way === "despawn") despawn();
              else engine.destroyEntity(self);
            },
            { wait: 1 },
            () => note("never"),
          ]);
          onStart(() => void start(made));
        });
        await engine.use(Actor._plugin);
        const actors = engine.run(() => useActor(Actor));
        const id = actors.spawn();
        despawn = () => actors.despawn(id);
        await advance(100);
      }
      expect([log, SLOTS - free()]).toEqual([["despawn@30", "destroyEntity@130"], 0]);
    }));
});

/** `fn`, failing on the 1000th call: a runaway sequence fails the test and does not hang it. */
function capped(fn: () => void): () => void {
  let calls = 0;
  return () => {
    if (++calls >= 1000) throw new Error("the sequence does not stop");
    fn();
  };
}

/** Fire, wait 1 s, fire, wait 1 s. */
function volley(note: Rig["note"]): SequenceStep[] {
  return [() => note("fire"), { wait: 1 }, () => note("fire"), { wait: 1 }];
}

describe("useSequence repeat", () => {
  it("repeat frames", async () => {
    await withRig(async ({ log, note, advance, sequence }) => {
      const steps = [() => note("a"), { wait: 1 }, () => note("b"), { wait: 2 }];
      start(sequence(steps, "done", repeat));
      await advance(240);
      expect(log).toEqual(["a@0", "b@60", "done@180", "a@180", "b@240"]);
    });
    await withRig(async ({ engine, log, note, advance, sequence }) => {
      const tween = tweenOf(engine);
      start(sequence([() => note("t"), { tween, from: 0, to: 1 }], "end", repeat));
      start(sequence([{ wait: 0.5 }], "once", { repeat: false }));
      await advance(70);
      expect(log).toEqual(["t@0", "end@30", "t@30", "once@30", "end@60", "t@60"]);
    });
  });

  it("repeat control", async () => {
    for (const way of ["reset", "pause", "play"] as const) {
      await withRig(async ({ log, note, advance, free, sequence }) => {
        let cycles = 0;
        const made: SequenceHandle = sequence([() => note("a"), { wait: 0.5 }], "done", repeat);
        made.onComplete(() => {
          if (++cycles === 2) made[way]();
        });
        start(made);
        await advance(100);
        const after = way === "play" ? ["a@60", "done@90", "a@90"] : [];
        expect([way, log, SLOTS - free()]).toEqual([
          way,
          ["a@0", "done@30", "a@30", "done@60", ...after],
          after.length === 0 ? 0 : 1,
        ]);
      });
    }

    await withRig(async ({ engine, log, note, advance, free }) => {
      for (const way of ["despawn", "release"] as const) {
        let end = (): void => {};
        let calls = 0;
        const Actor = defineActor(prefab, () => {
          const step = () => {
            note(way);
            if (++calls === 3) end();
          };
          const made = useSequence([step, () => note("then"), { wait: 0.5 }], repeat);
          onStart(() => void start(made));
        });
        await engine.use(Actor._plugin);
        if (way === "despawn") {
          const actors = engine.run(() => useActor(Actor));
          const id = actors.spawn();
          end = () => actors.despawn(id);
        } else {
          const Pool = defineActorPool(Actor, { size: 1 });
          await engine.use(Pool.plugin);
          const pool = engine.run(() => useActorPool(Pool));
          const id = pool.acquire();
          end = () => pool.release(id);
        }
        await advance(100);
      }
      const cycles = (way: string, from: number) => [
        `${way}@${from}`,
        `then@${from}`,
        `${way}@${from + 30}`,
        `then@${from + 30}`,
        `${way}@${from + 60}`,
      ];
      // `pool.release` takes effect at the end of the update: the step after it still runs.
      expect([log, SLOTS - free()]).toEqual([
        [...cycles("despawn", 0), ...cycles("release", 100), "then@160"],
        0,
      ]);
    });
  });

  it("zero time cycle", () =>
    withRig(async ({ engine, advance, sequence }) => {
      const calls = { bare: 0, empty: 0, tiny: 0, zero: 0, twice: 0, last: 0, first: 0 };
      const count = (key: keyof typeof calls) => capped(() => void calls[key]++);
      const instant = () => {
        const tween = engine.run(() => useTween<number>({ duration: 0 }));
        if (tween === null) throw new Error("no tween slot");
        return { tween, from: 0, to: 1 };
      };
      const made = [
        [count("bare")],
        [count("tiny"), { wait: 1e-12 }],
        [count("zero"), { wait: 0 }],
        [count("twice"), { wait: 0 }, { wait: 0 }],
        [count("last"), instant()],
        [instant(), count("first")],
      ].map((steps) => sequence(steps, undefined, repeat));
      const empty = sequence([], undefined, repeat);
      empty.onComplete(count("empty"));
      [...made, empty].forEach(start);
      const seen = [Object.values(calls)];
      await advance(2);
      seen.push(Object.values(calls));
      const release = engine.time.holdSimulation("game");
      await advance(5);
      seen.push(Object.values(calls));
      release();
      await advance(3);
      seen.push(Object.values(calls));
      expect(seen).toEqual([
        [1, 1, 1, 1, 1, 1, 0],
        [3, 3, 3, 3, 2, 3, 2],
        [3, 3, 3, 3, 2, 3, 2],
        [6, 6, 6, 6, 3, 6, 5],
      ]);
    }, 16));

  it("wait carry", () =>
    withRig(async ({ log, note, advance, sequence }) => {
      const step = (label: string) => () => note(label);
      const wait = { wait: 0.49 };
      const short = { wait: 0.001 };
      start(sequence([step("a"), wait, step("b"), wait, step("c"), wait], "d"));
      start(sequence([{ wait: 0.025 }, step("x"), short, step("y"), short, step("z")]));
      start(sequence([{ wait: 0.1 }], "tenth"));
      await advance(100);
      expect(log).toEqual(["a@0", "x@2", "y@2", "z@2", "tenth@6", "b@30", "c@59", "d@89"]);
    }));

  it("tween and zero wait end leftover", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      const tween = tweenOf(engine);
      const wait = { wait: 0.49 };
      const step = (label: string) => () => note(label);
      const tweened = [{ tween, from: 0, to: 1 }, step("t"), wait, step("w")];
      const zeroed = [wait, { wait: 0 }, step("z"), wait, step("y")];
      [tweened, zeroed].forEach((steps) => start(sequence(steps, undefined, repeat)));
      await advance(121);
      expect(log).toEqual(["t@30", "z@31", "w@60", "y@61", "t@90", "z@91", "w@120", "y@121"]);
    }));

  it("repeat no drift", () =>
    withRig(async ({ log, note, advance, sequence }) => {
      start(sequence([() => note("n"), { wait: 0.025 }], undefined, repeat));
      await advance(150);
      expect([log.length, log.at(-1)]).toEqual([101, "n@150"]);
    }));

  it("short cycles in one update", () =>
    withRig(async ({ engine, advance, sequence }) => {
      const codes: string[] = [];
      engine.errors.on((event) => void codes.push(event.code));
      let calls = 0;
      start(sequence([() => void calls++, { wait: 1e-6 }], undefined, repeat));
      await advance(1);
      expect([codes, calls > 16_000]).toEqual([[], true]);
    }));

  it("repeat hold", () =>
    withRig(async ({ engine, log, note, advance, sequence }) => {
      start(sequence(volley(note), undefined, repeat));
      await advance(30);
      const release = engine.time.holdSimulation("game");
      await advance(300);
      release();
      await advance(90);
      expect(log).toEqual(["fire@0", "fire@360", "fire@420"]);
    }));

  it("repeat overlay", () =>
    withRig(async ({ engine, log, note, advance }) => {
      const Turret = defineActor(prefab, () => {
        const made = useSequence(volley(note), repeat);
        onStart(() => void start(made));
      });
      await engine.use(Turret._plugin);
      const Level = defineScene(
        "Level",
        () => {
          const turrets = useActor(Turret);
          onEnter((_params, info) => {
            if (info?.fresh === true) turrets.spawn();
          });
        },
        { keepAlive: true },
      );
      const Menu = defineScene("Menu", () => {}, { overlay: "modal" });
      await startScenes(
        engine,
        (registry) => [Level, Menu].forEach((scene) => registry.register(scene)),
        "Level",
      );
      const scenes = engine.inject("scenes");
      await advance(30);
      await scenes.push("Menu");
      await advance(300);
      await scenes.back();
      await advance(90);
      expect(log).toEqual(["fire@0", "fire@360", "fire@420"]);
    }));

  it("pooled repeat", () =>
    withRig(async ({ engine, log, note, advance, free }) => {
      const made: SequenceHandle[] = [];
      const Actor = defineActor(prefab, () => {
        const wait = { wait: 0.5 };
        const sequence = useSequence([() => note("a"), wait, () => note("b"), wait], repeat);
        made.push(sequence);
        onStart(() => void start(sequence));
      });
      await engine.use(Actor._plugin);
      const Pool = defineActorPool(Actor, { size: 1 });
      await engine.use(Pool.plugin);
      const pool = engine.run(() => useActorPool(Pool));
      const id = pool.acquire();
      await advance(45);
      pool.release(id);
      await advance(60);
      const released = free();
      pool.acquire();
      await advance(60);
      const silent = [...log];
      made.forEach(start);
      await advance(70);
      expect([released, silent, log]).toEqual([
        SLOTS,
        ["a@0", "b@30"],
        ["a@0", "b@30", "a@165", "b@195", "a@225"],
      ]);
    }));
});
