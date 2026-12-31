/** On real wasm, an `onEnable` or `onDisable` made in a state of `useStates()` ends with it. */
import { getCurrentScope } from "@gwenjs/kit";
import { describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  onEnable,
  onRelease,
  onReset,
  useActor,
  useActorPool,
  useChildren,
  useStates,
} from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { createRealEngine } from "./harness";

const STEP = 1 / 60;
const Body = defineComponent({ name: "EnableStateBody", schema: { x: Types.f32 } });
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");

/** The calls made so far. `take` empties it. */
function journal() {
  const calls: string[] = [];
  return {
    note: (line: string) => (): void => void calls.push(line),
    take: (): string[] => calls.splice(0),
  };
}

interface Rig {
  readonly engine: GwenEngine;
  /** Run one frame, which also applies the releases asked so far. */
  readonly frame: () => Promise<void>;
}

/** Boot a real engine, run `body` on it, then dispose it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32 });
  try {
    await handle.advance(0, STEP);
    await body({ engine: handle.engine, frame: () => handle.advance(1, STEP) });
  } finally {
    await handle.dispose();
  }
}

/** A pool of one actor of `factory`. */
async function poolOf({ engine, frame }: Rig, name: string, factory: () => void) {
  const Actor = defineActor(name, prefab, factory);
  await engine.use(Actor._plugin);
  const definition = defineActorPool(Actor, { size: 1 });
  await engine.use(definition.plugin);
  const pool = engine.run(() => useActorPool(definition));
  return {
    acquire: (): EntityId => pool.acquire(),
    async release(id: EntityId): Promise<void> {
      pool.release(id);
      await frame();
    },
    /** How many `onEnable` and `onDisable` callbacks the actor holds. */
    held(id: EntityId): [number, number] {
      const instance = Actor._instances.get(id);
      return [instance?._enable.length ?? -1, instance?._disable.length ?? -1];
    },
  };
}

describe("onEnable and onDisable made in a state", () => {
  it("onEnable and onDisable made in a state end with the state", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let go = (): void => {};
      const pool = await poolOf(rig, "ends", () => {
        const first = useStates("a", {
          a: {
            enter: () => {
              onEnable(note("on 1a"));
              onDisable(note("off 1a"));
            },
          },
          b: { enter: () => onDisable(note("off 1b")) },
        });
        useStates("a", { a: { enter: () => onDisable(note("off 2a")) }, b: {} });
        go = () => first.go("b");
      });
      const id = pool.acquire();
      go();
      await pool.release(id);
      const released = take();

      // One machine changes state inside the `enter` of another, whose entries come after its own.
      let leave = (): void => {};
      const nested = await poolOf(rig, "ends-nested", () => {
        const second = useStates("a", {
          a: { enter: () => onDisable(note("off 2a")) },
          b: { enter: () => onDisable(note("off 2b")) },
        });
        const first = useStates("a", {
          a: {},
          b: {
            enter: () => {
              onDisable(note("off 1b"));
              second.go("b");
              onDisable(note("off 1b again"));
            },
          },
          c: {},
        });
        leave = () => {
          first.go("b");
          first.go("c");
        };
      });
      const other = nested.acquire();
      leave();
      await nested.release(other);

      expect([released, take()]).toEqual([["off 2a", "off 1b"], ["off 2b"]]);
    });
  });

  it("200 entries of a state hold as many callbacks as one", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let go = (_to: "a" | "b"): void => {};
      const pool = await poolOf(rig, "held", () => {
        const states = useStates("a", {
          a: {
            enter: () => {
              onEnable(note("on a"));
              onDisable(note("off a"));
            },
          },
          b: {},
        });
        go = (to) => states.go(to);
      });
      let id = pool.acquire();
      const one = pool.held(id);
      for (let i = 0; i < 200; i++) {
        go("b");
        go("a");
      }
      const entries = pool.held(id);
      for (let i = 0; i < 200; i++) {
        await pool.release(id);
        id = pool.acquire();
      }
      const lives = pool.held(id);
      take();
      await pool.release(id);
      const released = take();

      // Each `enter` of one machine changes the other, of the same actor.
      let turn = (_to: "a" | "b"): void => {};
      const chained = await poolOf(rig, "held-chained", () => {
        const second = useStates("a", {
          a: { enter: () => onDisable(note("off 2a")) },
          b: { enter: () => onDisable(note("off 2b")) },
        });
        const first = useStates("a", {
          a: { enter: () => second.go("a") },
          b: { enter: () => second.go("b") },
        });
        turn = (to) => first.go(to);
      });
      // Each `enter` of a boss changes its minion, another actor.
      let order = (_to: "a" | "b"): void => {};
      let charge = (_to: "a" | "b"): void => {};
      const minion = await poolOf(rig, "held-minion", () => {
        const states = useStates("a", {
          a: { enter: () => onDisable(note("off minion a")) },
          b: { enter: () => onDisable(note("off minion b")) },
        });
        order = (to) => states.go(to);
      });
      const Boss = defineActor("held-boss", prefab, () => {
        const states = useStates("a", {
          a: { enter: () => order("a") },
          b: { enter: () => order("b") },
        });
        charge = (to) => states.go(to);
      });
      await rig.engine.use(Boss._plugin);

      const own = chained.acquire();
      const led = minion.acquire();
      rig.engine.run(() => useActor(Boss).spawn());
      const before = [chained.held(own), minion.held(led)];
      for (let i = 0; i < 200; i++) {
        turn("b");
        turn("a");
        charge("b");
        charge("a");
      }
      const after = [chained.held(own), minion.held(led)];
      take();
      await chained.release(own);
      await minion.release(led);

      expect([entries, lives, released, after, take()]).toEqual([
        one,
        one,
        ["off a"],
        before,
        ["off 2a", "off minion a"],
      ]);
    });
  });

  it("a life that ends inside an enter leaves no callback of that state", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let go = (): void => {};
      let end = (): void => {};
      let adopt = (_child: EntityId): void => {};
      const Parent = defineActor("ends-parent", prefab, () => {
        const children = useChildren();
        adopt = (entityId) =>
          children.adopt({ entityId, api: undefined, moveTo() {}, despawn() {} });
      });
      await rig.engine.use(Parent._plugin);
      // The `enter` of `b` ends the parent, which gives the child back to its pool at once.
      const pool = await poolOf(rig, "ends-inside", () => {
        const states = useStates("a", {
          a: {
            enter: () => {
              onEnable(note("on a"));
              onDisable(note("off a"));
            },
          },
          b: {
            enter: () => {
              onEnable(note("on b"));
              onDisable(note("off b"));
              end();
            },
          },
        });
        go = () => states.go("b");
      });
      const parents = rig.engine.run(() => useActor(Parent));
      const parent = parents.spawn();
      const id = pool.acquire();
      const one = pool.held(id);
      adopt(id);
      end = () => parents.despawn(parent);
      go();
      const ended = take();
      await rig.frame();

      const next = pool.acquire();
      const acquired = take();
      const held = pool.held(next);
      await pool.release(next);

      expect([next, ended, acquired, held, take()]).toEqual([
        id,
        ["off b"],
        ["on a"],
        one,
        ["off a"],
      ]);
    });
  });

  it("a go from inside an onEnable or onDisable skips no callback and repeats none", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      // A callback of `a` leaves `a` in the loop of an acquire, a factory one in that of a release.
      const inner = await poolOf(rig, "inner", () => {
        onEnable(note("factory on 1"));
        onDisable(() => {
          note("factory off 1")();
          states.go("b");
        });
        const states = useStates("a", {
          a: {
            enter: () => {
              onEnable(() => {
                note("on a1")();
                states.go("b");
              });
              onEnable(note("on a2"));
              onDisable(note("off a"));
            },
          },
          b: {
            enter: () => {
              onEnable(note("on b"));
              onDisable(note("off b"));
            },
          },
        });
        useStates("a", { a: { enter: () => onEnable(note("on other")) } });
        onEnable(note("factory on 2"));
        onDisable(note("factory off 2"));
      });
      // A callback of the second machine leaves the state of the first, whose entries are before it.
      const across = await poolOf(rig, "across", () => {
        const first = useStates("a", {
          a: { enter: () => onEnable(note("on first a")) },
          b: {},
        });
        useStates("a", {
          a: {
            enter: () => {
              onEnable(() => {
                note("on second 1")();
                first.go("b");
              });
              onEnable(note("on second 2"));
            },
          },
        });
      });

      let id = inner.acquire();
      await inner.release(id);
      const released = take();
      id = inner.acquire();
      const acquired = take();

      let other = across.acquire();
      await across.release(other);
      other = across.acquire();
      const crossed = take();
      const second = across.held(other);
      for (let i = 0; i < 3; i++) {
        await across.release(other);
        other = across.acquire();
      }

      expect([released, acquired, crossed, across.held(other)]).toEqual([
        ["factory off 1", "factory off 2", "off b"],
        ["factory on 1", "factory on 2", "on a1", "on other", "on b"],
        ["on first a", "on second 1", "on second 2"],
        second,
      ]);
    });
  });

  it("the live state is called once in each life, each useStates for itself", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let go = (_to: "a" | "b"): void => {};
      const enter = (name: string) => () => {
        onEnable(note(`on ${name}`));
        onDisable(note(`off ${name}`));
      };
      const pool = await poolOf(rig, "live", () => {
        const first = useStates("a", { a: { enter: enter("1a") }, b: { enter: enter("1b") } });
        useStates("a", { a: { enter: enter("2a") } });
        go = (to) => first.go(to);
      });
      const lives: string[][] = [];
      for (let life = 0; life < 3; life++) {
        const id = pool.acquire();
        lives.push(take());
        go("b");
        go("a");
        lives.push(take());
        await pool.release(id);
        lives.push(take());
      }
      // The first life is a spawn: no `onEnable`.
      const reused = [["on 1a", "on 2a"], [], ["off 2a", "off 1a"]];
      expect(lives).toEqual([[], [], ["off 2a", "off 1a"], ...reused, ...reused]);
    });
  });

  it("a pause and a resume call onStateChange and no callback of a state or factory", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let scope = getCurrentScope();
      let go = (): void => {};
      const factory = (): void => {
        scope = getCurrentScope();
        scope?.onStateChange((state) => note(state)());
        onEnable(note("factory on"));
        onDisable(note("factory off"));
        const states = useStates("a", {
          a: { enter: () => onDisable(note("off a")) },
          b: {
            enter: () => {
              onEnable(note("on b"));
              onDisable(note("off b"));
            },
          },
        });
        go = () => states.go("b");
      };
      const pauses: string[][] = [];
      const pause = (): void => {
        take();
        scope?.pause();
        scope?.resume();
        pauses.push(take());
      };

      const pool = await poolOf(rig, "paused-pooled", factory);
      const id = pool.acquire();
      go();
      pause();
      await pool.release(id);
      const released = take();

      const Alone = defineActor("paused-alone", prefab, factory);
      await rig.engine.use(Alone._plugin);
      rig.engine.run(() => useActor(Alone).spawn());
      go();
      pause();

      expect([pauses, released]).toEqual([
        [
          ["dormant", "active"],
          ["dormant", "active"],
        ],
        ["factory off", "off b", "dormant"],
      ]);
    });
  });

  it("a state whose enter threw stays live until the next go", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let pick: "a" | "b" = "a";
      let go = (_to: "b" | "c"): void => {};
      const pool = await poolOf(rig, "threw", () => {
        onReset(() => states.go(pick));
        const states = useStates("a", {
          a: { enter: () => onDisable(note("off a")) },
          b: {
            enter: () => {
              onDisable(note("off b"));
              throw boom;
            },
          },
          c: { enter: () => onDisable(note("off c")) },
        });
        go = (to) => states.go(to);
      });
      const lives: string[][] = [];
      const release = async (id: EntityId): Promise<void> => {
        take();
        await pool.release(id);
        lives.push(take());
      };

      let id = pool.acquire();
      expect(() => go("b")).toThrow(boom);
      await release(id);

      id = pool.acquire();
      expect(() => go("b")).toThrow(boom);
      go("c");
      await release(id);

      await release(pool.acquire());

      // The reuse fails: the undo calls it, once.
      pick = "b";
      take();
      expect(() => pool.acquire()).toThrow(boom);
      lives.push(take());
      pick = "a";
      await release(pool.acquire());

      expect(lives).toEqual([["off b"], ["off c"], ["off a"], ["off b"], ["off a"]]);
    });
  });

  it("an acquire, a release and both failed reuses keep their order in a second life", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let fail: "nothing" | "reset" | "enter" | "enable" = "nothing";
      const throwIf = (at: typeof fail): void => {
        if (fail === at) throw boom;
      };
      const pool = await poolOf(rig, "order", () => {
        onReset(() => {
          note("reset")();
          throwIf("reset");
        });
        onEnable(note("factory on 1"));
        onDisable(note("factory off 1"));
        onRelease(note("release"));
        useStates("a", {
          a: {
            enter: () => {
              note("enter")();
              onEnable(() => {
                note("state on")();
                throwIf("enable");
              });
              onDisable(note("state off"));
              throwIf("enter");
            },
            exit: note("exit"),
          },
        });
        onEnable(note("factory on 2"));
        onDisable(note("factory off 2"));
      });
      await pool.release(pool.acquire());
      take();

      const id = pool.acquire();
      const acquired = take();
      await pool.release(id);
      const released = take();
      const failed: string[][] = [];
      for (const at of ["reset", "enter", "enable"] as const) {
        fail = at;
        expect(() => pool.acquire()).toThrow(boom);
        failed.push(take());
      }

      const release = ["factory off 1", "exit", "factory off 2", "state off", "release"];
      const reuse = ["reset", "factory on 1", "enter"];
      expect([acquired, released, ...failed]).toEqual([
        [...reuse, "factory on 2", "state on"],
        release,
        ["reset", "factory off 1", "factory off 2", "release"],
        [...reuse, ...release],
        [...reuse, "factory on 2", "state on", ...release],
      ]);
    });
  });

  it("a release of a paused actor calls each live onDisable once", async () => {
    await withEngine(async (rig) => {
      const { note, take } = journal();
      let scope = getCurrentScope();
      let go = (): void => {};
      const pool = await poolOf(rig, "paused-release", () => {
        scope = getCurrentScope();
        onDisable(note("factory off"));
        const states = useStates("a", {
          a: { enter: () => onDisable(note("off a")) },
          b: { enter: () => onDisable(note("off b")) },
        });
        useStates("a", { a: { enter: () => onDisable(note("off other")) } });
        go = () => states.go("b");
      });
      const id = pool.acquire();
      go();
      scope?.pause();
      await pool.release(id);
      expect(take()).toEqual(["factory off", "off other", "off b"]);
    });
  });
});
