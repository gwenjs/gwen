/** On real wasm, `useStates()` runs the state machine of one actor through each of its lives. */
import { describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type {
  AutoImport,
  GwenErrorPayload,
  GwenKit,
  GwenLogEntry,
  GwenScopeState,
  IGwenScope,
} from "@gwenjs/schema";

import type * as StatesModule from "../../src/actor/index.js";
import type { State } from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import { engineContext } from "../../src/engine/context.js";
import { countHookListeners } from "../../src/engine/hook-dispatch.js";
import { GwenScope } from "../../src/context/scope.js";
import { GwenContextError, onCleanup, useEngine, useHook } from "../../src/index";
import { onUpdate, useTimer } from "../../src/system/index";
import { useSequence } from "../../src/tween/index";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  onDisable,
  onEnable,
  onFactoryEnd,
  onRelease,
  onReset,
  onStart,
  tryUseEntityId,
  useActor,
  useActorPool,
  useChildren,
  useSelf,
} from "../../src/actor/index";
import type { ActorSelf } from "../../src/actor/index";
import actorModule from "../../src/actor/module.js";
import { startScenes, TweenPlugin } from "../../src/bootstrap";
import { defineScene, onEnter } from "../../src/scene-entry";
import { manifestOf, navigatorOf } from "../scene/support/scene-nav-harness.js";
import { createRealEngine } from "./harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    /** A custom event of the state tests. */
    "states:ping": () => void;
  }
}

const STEP = 1 / 60;
const Body = defineComponent({ name: "UseStatesBody", schema: { x: Types.f32 } });
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");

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

interface Rig {
  readonly engine: GwenEngine;
  readonly useStates: UseStates;
  readonly events: GwenErrorPayload[];
  readonly entries: GwenLogEntry[];
  /** Run `count` frames of `STEP`. */
  readonly frames: (count?: number) => Promise<void>;
}

/** Load `useStates`, boot a real engine, run `body` on it, then dispose it. */
async function withEngine(body: (rig: Rig) => Promise<void>): Promise<void> {
  const useStates = await loadUseStates();
  const events: GwenErrorPayload[] = [];
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  const off = handle.engine.errors.on((event) => void events.push(event));
  const frames = async (count = 1): Promise<void> => {
    for (let i = 0; i < count; i++) await handle.engine.advance(STEP);
  };
  try {
    await handle.advance(0, STEP);
    await body({ engine: handle.engine, useStates, events, entries, frames });
  } finally {
    off();
    await handle.dispose();
  }
}

/** What `fn` throws, or `undefined`. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error;
  }
}

/** An actor of `factory`, installed on `engine`. */
async function actorOf(engine: GwenEngine, name: string, factory: () => void) {
  const Actor = defineActor(name, prefab, factory);
  await engine.use(Actor._plugin);
  const spawn = (): EntityId => engine.run(() => Actor._plugin.spawn());
  return { Actor, spawn };
}

/** A pooled actor of `factory`, installed on `engine`. */
async function poolOf(engine: GwenEngine, name: string, factory: () => void) {
  const { Actor } = await actorOf(engine, name, factory);
  const definition = defineActorPool(Actor, { size: 1 });
  await engine.use(definition.plugin);
  return { Actor, pool: engine.run(() => useActorPool(definition)) };
}

type Name = "a" | "b" | "c";

interface Machine {
  readonly current: string;
  go(state: Name): void;
}

/** A machine of a, b and c, started in a, that logs each callback, then runs its `on`. */
function kitOf(useStates: UseStates) {
  const log: string[] = [];
  const on: Partial<Record<`${"enter" | "update" | "exit"} ${Name}`, () => void>> = {};
  const machines: Machine[] = [];
  const run = (key: `${"enter" | "update" | "exit"} ${Name}`): void => {
    log.push(key);
    on[key]?.();
  };
  const state = (name: Name): State => ({
    enter: () => run(`enter ${name}`),
    update: () => run(`update ${name}`),
    exit: () => run(`exit ${name}`),
  });
  return {
    log,
    on,
    factory: (): void => {
      machines.push(useStates("a", { a: state("a"), b: state("b"), c: state("c") }));
    },
    go: (to: Name): void => machines[0]?.go(to),
    current: (): string | undefined => machines[0]?.current,
    /** The log so far, which starts again empty. */
    take: (): string[] => log.splice(0),
  };
}

/** A keepAlive level that spawns one `spawn`, with a modal over it and a plain scene beside it. */
async function level(engine: GwenEngine, spawn: () => () => void) {
  const Level = defineScene(
    "Level",
    () => {
      const once = [spawn()];
      onEnter(() => once.splice(0).forEach((run) => run()));
    },
    { keepAlive: true },
  );
  const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
  const House = defineScene("House", () => {});
  await startScenes(engine, manifestOf(Level, Pause, House), "Level");
  return navigatorOf(engine);
}

/** The scope of the code now running: of an actor in its factory, of a state in its `enter`. */
function current(): IGwenScope {
  const scope = getCurrentScope();
  if (scope === null) throw new Error("no scope");
  return scope;
}

/** What the watched scopes heard, in one list, and the scope of each actor kept. */
function pauses() {
  const heard: string[] = [];
  const actors: IGwenScope[] = [];
  return {
    heard,
    actors,
    keep: (): IGwenScope => {
      const scope = current();
      actors.push(scope);
      return scope;
    },
    /** Log each change of the current scope, with what it reads then, and run `then`. */
    watch: (who: string, then: (state: GwenScopeState) => void = () => {}): IGwenScope => {
      const scope = current();
      scope.onStateChange((state) => {
        heard.push(`${who} ${state} ${scope.state} ${scope.paused}`);
        then(state);
      });
      return scope;
    },
    /** Log what the current scope reads at its birth. */
    born: (who: string): void => {
      const scope = current();
      heard.push(`${who} born ${scope.state} ${scope.paused}`);
    },
    take: (): string[] => heard.splice(0),
  };
}

describe("useStates", () => {
  it("outside a factory", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const call = (): unknown => useStates("a", { a: {} });
      const errors: unknown[] = [];
      const probe = (): void => void errors.push(thrownBy(call));
      const machines: Array<{ go(state: "b"): void }> = [];
      const { spawn } = await actorOf(engine, "outside", () => {
        onStart(probe);
        machines.push(useStates("a", { a: { enter: probe, update: probe, exit: probe }, b: {} }));
      });
      probe();
      engine.run(probe);
      spawn();
      await frames();
      machines[0]?.go("b");
      expect(
        errors.map((error) =>
          error instanceof GwenContextError ? [error.code, error.composable] : error,
        ),
      ).toEqual(Array.from({ length: 6 }, () => ["CORE:OUTSIDE_ACTOR_CONTEXT", "useStates"]));
    });
  });

  it("a state registers no end", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      /** Where `onFactoryEnd` was called, the id read there, and what it answered. */
      const calls: Array<[string, EntityId | undefined, unknown]> = [];
      const ran: string[] = [];
      const ask = (where: string) => (): void => {
        const answer: unknown = onFactoryEnd(() => void ran.push(where));
        calls.push([where, tryUseEntityId(), answer]);
      };
      const inner = await actorOf(engine, "made-in-a-state", ask("inner factory"));
      let made: EntityId | undefined;
      const machines: Array<{ go(state: "b"): void }> = [];
      const { spawn } = await actorOf(engine, "no-end", () => {
        ask("factory")();
        const a = { enter: ask("enter a"), exit: ask("exit a") };
        const b = {
          enter: () => {
            ask("enter b")();
            // A factory run by a state is still a factory.
            made = inner.spawn();
          },
        };
        machines.push(useStates("a", { a, b }));
      });
      const id = spawn();
      machines[0]?.go("b");
      await frames();
      expect([calls, ran]).toEqual([
        [
          ["factory", id, true],
          ["enter a", id, false],
          ["exit a", id, false],
          ["enter b", id, false],
          ["inner factory", made, true],
        ],
        ["factory", "inner factory"],
      ]);
    });
  });

  it("enters each life", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const log: string[] = [];
      const note = (line: string) => (): void => void log.push(line);
      const { pool } = await poolOf(engine, "lives", () => {
        onStart(note("start 1"));
        onEnable(note("enable 1"));
        const machine = useStates("a", { a: { enter: note("enter a") }, b: {} });
        log.push(`built in ${machine.current}`);
        onStart(note("start 2"));
        onEnable(note("enable 2"));
      });
      const id = pool.acquire();
      const first = log.splice(0);
      pool.release(id);
      await frames();
      log.splice(0);
      pool.acquire();
      expect([first, log]).toEqual([
        ["built in a", "start 1", "enter a", "start 2"],
        ["enable 1", "enter a", "enable 2"],
      ]);
    });
  });

  it("updates current", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const log: string[] = [];
      let leave = false;
      const machines: Array<{ go(state: "b"): void }> = [];
      const { spawn } = await actorOf(engine, "updates", () => {
        machines.push(
          useStates("a", {
            a: {
              update: (dt) => {
                log.push(`a ${dt.toFixed(4)}`);
                if (leave) machines[0]?.go("b");
              },
            },
            b: { update: (dt) => void log.push(`b ${dt.toFixed(4)}`) },
          }),
        );
      });
      spawn();
      await frames();
      leave = true;
      await frames();
      const left = [...log];
      await frames();
      const [a, b] = ["a", "b"].map((name) => `${name} ${STEP.toFixed(4)}`);
      expect([left, log]).toEqual([
        [a, a],
        [a, a, b],
      ]);
    });
  });

  it("go order", async () => {
    await withEngine(async ({ engine, useStates }) => {
      const kit = kitOf(useStates);
      const seen: Array<string | undefined> = [];
      kit.on["exit a"] = () => void seen.push(kit.current());
      kit.on["enter b"] = () => void seen.push(kit.current());
      const { spawn } = await actorOf(engine, "order", kit.factory);
      spawn();
      kit.take();
      kit.go("b");
      const moved = kit.take();
      kit.go("b");
      expect([moved, seen, kit.take()]).toEqual([["exit a", "enter b"], ["a", "b"], []]);
    });
  });

  it("keeps a nested go", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      /** A spawned machine in a, its log empty. */
      const fresh = async (name: string) => {
        const kit = kitOf(useStates);
        const { spawn } = await actorOf(engine, name, kit.factory);
        spawn();
        kit.take();
        return kit;
      };
      const last = await fresh("nested-last");
      last.on["enter b"] = () => {
        last.go("c");
        last.go("a");
      };
      last.go("b");
      const held = [last.take(), last.current()];
      await frames();
      expect([held, last.take()]).toEqual([
        [["exit a", "enter b"], "b"],
        ["exit b", "enter a", "update a"],
      ]);
      const direct = await fresh("nested-direct");
      direct.on["enter b"] = () => direct.go("c");
      direct.go("b");
      direct.go("a");
      direct.take();
      await frames();
      expect(direct.take().filter((line) => line !== "update b")).toEqual(["update a"]);
      const leaving = await fresh("nested-exit");
      leaving.on["exit a"] = () => leaving.go("c");
      leaving.go("b");
      const before = [leaving.take(), leaving.current()];
      await frames();
      expect([before, leaving.take().slice(0, 3)]).toEqual([
        [["exit a", "enter b"], "b"],
        ["exit b", "enter c", "update c"],
      ]);
      // Two actors that send each other a `go` on each entry.
      const peers: Array<{ readonly current: string; go(state: "on" | "off"): void }> = [];
      let entries = 0;
      const send = (self: number) => (): void => {
        entries += 1;
        const other = peers[1 - self];
        other?.go(other.current === "on" ? "off" : "on");
      };
      let next = 0;
      const { spawn } = await actorOf(engine, "mutual", () => {
        const self = next++;
        peers.push(useStates("on", { on: { enter: send(self) }, off: { enter: send(self) } }));
      });
      spawn();
      spawn();
      const counts = [entries];
      await frames();
      counts.push(entries);
      await frames();
      counts.push(entries);
      expect(counts).toEqual([3, 5, 7]);
    });
  });

  it("early go", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      const { pool } = await poolOf(engine, "early", () => {
        onReset(() => kit.go("c"));
        kit.factory();
        kit.go("b");
      });
      const id = pool.acquire();
      const first = kit.take();
      pool.release(id);
      await frames();
      const ended = [kit.take(), kit.current()];
      pool.acquire();
      expect([first, ended, kit.take()]).toEqual([
        ["enter b"],
        [["update b", "exit b"], "a"],
        ["enter c"],
      ]);
    });
  });

  it("late go", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const asleep = kitOf(useStates);
      const { pool } = await poolOf(engine, "late-pool", () => {
        asleep.factory();
        onDisable(() => asleep.go("b"));
        onRelease(() => asleep.go("c"));
      });
      pool.release(pool.acquire());
      await frames();
      asleep.go("b");
      await frames();
      expect([asleep.take(), asleep.current()]).toEqual([["enter a", "update a", "exit a"], "a"]);
      for (const end of ["despawn", "destroyEntity"] as const) {
        const gone = kitOf(useStates);
        const { Actor, spawn } = await actorOf(engine, `late-${end}`, () => {
          onDestroy(() => gone.go("b"));
          gone.factory();
        });
        const id = spawn();
        if (end === "despawn") engine.run(() => Actor._plugin.despawn(id));
        else engine.destroyEntity(id);
        gone.go("c");
        await frames();
        expect([end, gone.take(), gone.current()]).toEqual([end, ["enter a", "exit a"], "a"]);
      }
    });
  });

  it("ends entry work", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      const work: string[] = [];
      kit.on["enter a"] = () => {
        onUpdate(() => void work.push("update"));
        useHook("states:ping", () => void work.push("ping"));
        onCleanup(() => void work.push("cleanup"));
        useTimer(0, () => void work.push("timer"));
      };
      // The machine updates before the entry work of the same frame.
      kit.on["update a"] = () => kit.go("b");
      const { spawn } = await actorOf(engine, "entry-work", kit.factory);
      spawn();
      await frames();
      const left = work.splice(0);
      await engine.hooks.callHook("states:ping");
      await frames(3);
      expect([left, work]).toEqual([["cleanup"], []]);
      const late = kitOf(useStates);
      let fired = 0;
      let control = 0;
      const hit = (): void => {
        fired += 1;
        late.go("b");
      };
      late.on["enter a"] = () => void useTimer(0.03, hit, { repeat: true });
      const catchUp = await actorOf(engine, "entry-catch-up", () => {
        late.factory();
        onStart(() => void useTimer(0.03, () => void (control += 1), { repeat: true }));
      });
      catchUp.spawn();
      await engine.advance(0.1);
      expect([control, fired, late.current()]).toEqual([3, 1, "b"]);
    });
  });

  it("halted scene", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      const fired: string[] = [];
      for (const name of ["a", "b"] as const) {
        kit.on[`enter ${name}`] = () => void useTimer(3 * STEP, () => void fired.push(name));
      }
      const { Actor } = await actorOf(engine, "halted", kit.factory);
      const navigator = await level(engine, () => {
        const actors = useActor(Actor);
        return () => void actors.spawn();
      });
      /** The updates and the timers of 6 frames. */
      const ran = async (): Promise<[number, string[]]> => {
        kit.take();
        await frames(6);
        return [kit.take().filter((line) => line.startsWith("update")).length, fired.splice(0)];
      };
      await frames();
      await navigator.push("Pause");
      const covered = await ran();
      await navigator.back();
      const back = await ran();
      await navigator.push("Pause");
      kit.go("b");
      const born = await ran();
      await navigator.back();
      const uncovered = await ran();
      await navigator.push("House");
      kit.go("a");
      const asleep = await ran();
      await navigator.back();
      const awake = await ran();
      expect({ covered, back, born, uncovered, asleep, awake }).toEqual({
        covered: [0, []],
        back: [6, ["a"]],
        born: [0, []],
        uncovered: [6, ["b"]],
        asleep: [0, []],
        awake: [6, ["a"]],
      });
    });
  });

  it("owns its timers", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      let fired = 0;
      kit.on["enter b"] = () => void useTimer(3 * STEP, () => void (fired += 1));
      const owner = await actorOf(engine, "timer-owner", kit.factory);
      owner.spawn();
      const { pool } = await poolOf(engine, "timer-caller", () => kit.go("b"));
      const caller = pool.acquire();
      pool.release(caller);
      await frames(6);
      expect([pool.stats().active, kit.current(), fired]).toEqual([0, "b", 1]);
    });
  });

  it("1000 entries", async () => {
    await withEngine(async ({ engine, useStates }) => {
      await engine.use(TweenPlugin({ poolSize: 8 }));
      let cleaned = 0;
      const machines: Array<{ go(state: "a" | "b"): void }> = [];
      const scopes: GwenScope[] = [];
      const entry: State = {
        enter: () => {
          onUpdate(() => {});
          useHook("states:ping", () => {});
          useTimer(10, () => {});
          useSequence([{ wait: 1 }]);
          onCleanup(() => void (cleaned += 1));
        },
      };
      const { Actor } = await actorOf(engine, "thousand", () => {
        const scope = GwenScope.current();
        if (scope !== null) scopes.push(scope);
        machines.push(useStates("a", { a: entry, b: entry }));
      });
      const ids: EntityId[] = [];
      await level(engine, () => {
        const actors = useActor(Actor);
        return () => void ids.push(actors.spawn());
      });
      const held = () => ({
        owned: scopes[0]?.owner?._owned?.size,
        slots: scopes[0]?._hookable._slots.length,
        listeners: countHookListeners(engine.hooks),
        cleanups: scopes[0]?.cleanupCount,
        release: ids.map((id) => Actor._instances.get(id)?._release.length),
      });
      machines[0]?.go("b");
      const before = held();
      for (let i = 0; i < 1000; i++) machines[0]?.go(i % 2 === 0 ? "a" : "b");
      expect([held(), cleaned, (before.owned ?? 0) >= 2]).toEqual([before, 1001, true]);
    });
  });

  it("exits at the end", async () => {
    for (const end of ["release", "release, nested go", "despawn", "destroyEntity"] as const) {
      await withEngine(async ({ engine, frames, useStates }) => {
        const kit = kitOf(useStates);
        const pooled = end.startsWith("release");
        let fired = 0;
        kit.on["enter b"] = () => {
          useTimer(3 * STEP, () => void (fired += 1));
          if (end === "release, nested go") kit.go("c");
        };
        kit.on["exit b"] = () => kit.go("c");
        const { Actor, pool } = await poolOf(engine, "ending", kit.factory);
        const id = pool.acquire();
        // A release enters b from the update of its own frame, so the life ends with b entered.
        if (pooled) {
          kit.on["update a"] = () => {
            pool.release(id);
            kit.go("b");
          };
        } else kit.go("b");
        kit.take();
        if (end === "despawn") engine.run(() => Actor._plugin.despawn(id));
        if (end === "destroyEntity") engine.destroyEntity(id);
        await frames(6);
        const ended = kit.take().filter((line) => !line.startsWith("update"));
        const left = pooled ? ["exit a", "enter b", "exit b"] : ["exit b"];
        expect([end, ended, fired, kit.current()]).toEqual([end, left, 0, "a"]);
        if (!pooled) return;
        // The next life gets neither the timer nor the waiting `go` of the old one.
        kit.on["update a"] = () => {};
        pool.acquire();
        await frames(6);
        const next = kit.take().filter((line) => !line.startsWith("update"));
        expect([end, next, fired, kit.current()]).toEqual([end, ["enter a"], 0, "a"]);
      });
    }
  });

  it("self end logs", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      /** A machine of an unpooled actor. `release` ends the actor. */
      const fresh = async (name: string, inFactory = false) => {
        const kit = kitOf(useStates);
        const selves: ActorSelf[] = [];
        const { spawn } = await actorOf(engine, name, () => {
          const self = useSelf();
          selves.push(self);
          kit.factory();
          if (inFactory) self.release();
        });
        return { ...kit, spawn, release: (): void => selves[0]?.release() };
      };
      const early = await fresh("self-factory", true);
      early.spawn();
      await frames();
      expect(early.take()).toEqual([]);
      const updating = await fresh("self-update");
      updating.on["update a"] = updating.release;
      updating.spawn();
      updating.take();
      await frames(2);
      expect(updating.take()).toEqual(["update a", "exit a"]);
      const entering = await fresh("self-enter");
      const work: string[] = [];
      entering.on["enter a"] = () => {
        entering.release();
        useHook("states:ping", () => void work.push("ping"));
        useTimer(0, () => void work.push("timer"));
      };
      const listeners = countHookListeners(engine.hooks);
      entering.spawn();
      await engine.hooks.callHook("states:ping");
      await frames(2);
      expect([entering.take(), work, countHookListeners(engine.hooks) - listeners]).toEqual([
        ["enter a", "exit a"],
        [],
        0,
      ]);
      const leaving = await fresh("self-exit");
      leaving.on["exit a"] = leaving.release;
      leaving.spawn();
      leaving.take();
      leaving.go("b");
      await frames(2);
      expect([leaving.take(), leaving.current()]).toEqual([["exit a"], "a"]);
    });
  });

  it("one state per actor", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const log: string[] = [];
      const machines: Array<{ readonly current: string; go(state: "b"): void }> = [];
      const { spawn } = await actorOf(engine, "shared-none", () => {
        const at = machines.length;
        machines.push(
          useStates("a", {
            a: { update: () => void log.push(`a ${at}`) },
            b: { update: () => void log.push(`b ${at}`) },
          }),
        );
      });
      spawn();
      spawn();
      machines[0]?.go("b");
      await frames();
      expect([machines.map((machine) => machine.current), log]).toEqual([
        ["b", "a"],
        ["b 0", "a 1"],
      ]);
    });
  });

  it("survives a throw", async () => {
    const fail = (): void => {
      throw boom;
    };

    // `exit` or `enter` throws in a `go` made outside: the caller gets the error.
    await withEngine(async ({ engine, useStates }) => {
      const kit = kitOf(useStates);
      let pings = 0;
      kit.on["enter a"] = () => void useHook("states:ping", () => void (pings += 1));
      kit.on["exit a"] = fail;
      const { spawn } = await actorOf(engine, "throw-outside", kit.factory);
      spawn();
      kit.take();
      const exit = [thrownBy(() => kit.go("b")), kit.take(), kit.current()];
      await engine.hooks.callHook("states:ping");
      kit.on["enter c"] = fail;
      const enter = [thrownBy(() => kit.go("c")), kit.take(), kit.current()];
      kit.go("b");
      expect([exit, pings, enter, kit.take()]).toEqual([
        [boom, ["exit a", "enter b"], "b"],
        0,
        [boom, ["exit b", "enter c"], "c"],
        ["exit c", "enter b"],
      ]);
    });

    // The first life: `spawn` throws. A pool life: `acquire` throws and the slot comes back.
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      kit.on["enter a"] = fail;
      const { spawn } = await actorOf(engine, "throw-spawn", kit.factory);
      const spawned = thrownBy(spawn);
      await frames();
      expect([spawned, kit.take()]).toEqual([boom, ["enter a", "exit a"]]);

      const reused = kitOf(useStates);
      const { pool } = await poolOf(engine, "throw-acquire", reused.factory);
      const id = pool.acquire();
      pool.release(id);
      await frames();
      reused.take();
      reused.on["enter a"] = fail;
      const acquired = thrownBy(() => pool.acquire());
      const slots = [pool.stats().active, pool.stats().available];
      reused.on["enter a"] = () => {};
      expect([acquired, reused.take(), slots, pool.acquire()]).toEqual([
        boom,
        ["enter a", "exit a"],
        [0, 1],
        id,
      ]);
    });

    // In `update` the bus gets the error, with the actor as target.
    await withEngine(async ({ engine, events, frames, useStates }) => {
      const kit = kitOf(useStates);
      kit.on["update a"] = () => kit.go("b");
      kit.on["enter b"] = fail;
      const { spawn } = await actorOf(engine, "throw-update", kit.factory);
      spawn();
      await frames(2);
      expect(events.map((event) => [event.error, event.target?.kind, event.target?.name])).toEqual([
        [boom, "actor", "throw-update"],
      ]);
    });

    // A pool release reports on the bus, a despawn logs.
    await withEngine(async ({ engine, events, entries, frames, useStates }) => {
      const released = kitOf(useStates);
      released.on["exit a"] = fail;
      const { pool } = await poolOf(engine, "throw-release", released.factory);
      pool.release(pool.acquire());
      await frames();
      expect([events.map((event) => [event.error, event.source]), pool.stats().available]).toEqual([
        [[boom, "pool:throw-release"]],
        1,
      ]);

      const despawned = kitOf(useStates);
      despawned.on["exit a"] = fail;
      const { Actor, spawn } = await actorOf(engine, "throw-despawn", despawned.factory);
      const id = spawn();
      engine.run(() => Actor._plugin.despawn(id));
      const logged = entries
        .filter((entry) => entry.message === "onDestroy threw during despawn")
        .map((entry) => entry.payload?.error);
      expect([logged, engine.isAlive(id)]).toEqual([["Error: boom"], false]);
    });
  });

  it("stays isolated", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const kit = kitOf(useStates);
      const work: string[] = [];
      kit.on["update a"] = () => {
        throw boom;
      };
      kit.on["enter b"] = () => {
        onUpdate(() => void work.push("update"));
        useHook("states:ping", () => void work.push("ping"));
      };
      const { spawn } = await actorOf(engine, "isolated", kit.factory);
      spawn();
      await frames();
      kit.take();
      kit.go("b");
      await engine.hooks.callHook("states:ping");
      await frames(2);
      expect([kit.take(), work, engine.isolated().map((target) => target.name)]).toEqual([
        ["exit a", "enter b"],
        [],
        ["isolated"],
      ]);
    });
  });

  it("runs on its engine", async () => {
    await withEngine((one) =>
      withEngine(async (two) => {
        const { useStates } = two;
        const seen: GwenEngine[] = [];
        const see = (): void => void seen.push(useEngine());
        const machines: Array<{ go(state: "a" | "b"): void }> = [];
        const { spawn } = await actorOf(one.engine, "two-engines", () => {
          const state = { enter: see, exit: see };
          machines.push(useStates("a", { a: state, b: state }));
        });
        spawn();
        seen.splice(0);
        machines[0]?.go("b");
        const outside = engineContext.tryUse() ?? null;
        const after = two.engine.run(() => {
          machines[0]?.go("a");
          return useEngine();
        });
        expect([seen, outside, after]).toEqual([
          Array.from({ length: 4 }, () => one.engine),
          null,
          two.engine,
        ]);
      }),
    );
  });

  it("the scope of a state has the actor scope as parent and is not among its children", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const order: string[] = [];
      /** By callback: whether the current scope is the one of the factory, or sits under it. */
      const seen: string[] = [];
      const childCounts: number[] = [];
      let actor: IGwenScope | null = null;
      let go = (): void => {};
      const see = (at: string): void => {
        const scope = getCurrentScope();
        const own = scope === actor && scope?.parent?.meta.type !== "actor";
        seen.push(`${at}: ${own ? "actor" : scope?.parent === actor ? "under" : "apart"}`);
        childCounts.push(actor?.childCount ?? -1);
      };
      const state = (name: string): State => ({
        enter: () => {
          see(`enter ${name}`);
          onCleanup(() => void order.push(`cleanup of ${name}`));
        },
        exit: () => {
          see(`exit ${name}`);
          order.push(`exit ${name}`);
        },
      });
      const child = await actorOf(engine, "scope-child", () => {
        onDestroy(() => void order.push("onDestroy of the child"));
      });
      const { Actor, spawn } = await actorOf(engine, "scope-parent", () => {
        actor = getCurrentScope();
        see("factory");
        useChildren().add(child.Actor);
        onDestroy(() => void order.push("onDestroy"));
        onCleanup(() => void order.push("cleanup of the actor"));
        const states = useStates("a", { a: state("a"), b: state("b") });
        go = () => states.go("b");
      });
      const definition = defineActorPool(Actor, { size: 1 });
      await engine.use(definition.plugin);
      const pool = engine.run(() => useActorPool(definition));
      const pooled = pool.acquire();
      go();
      pool.release(pooled);
      await frames();
      pool.acquire();
      const pooledSeen = seen.splice(0);
      const id = spawn();
      go();
      order.splice(0);
      engine.run(() => Actor._plugin.despawn(id));
      const despawn = order.splice(0);

      expect({ pooledSeen, childCounts: [...new Set(childCounts)], despawn }).toEqual({
        pooledSeen: [
          "factory: actor",
          "enter a: under",
          "exit a: actor",
          "enter b: under",
          "exit b: actor",
          "enter a: under",
        ],
        childCounts: [0],
        despawn: [
          "onDestroy of the child",
          "onDestroy",
          "exit b",
          "cleanup of b",
          "cleanup of the actor",
        ],
      });
    });
  });

  it("a state hears its actor", async () => {
    await withEngine(async ({ engine, useStates }) => {
      const seen = pauses();
      const { spawn } = await actorOf(engine, "hears", () => {
        const at = seen.actors.length;
        seen.keep();
        seen.watch(`actor ${at}`);
        useStates("a", { a: { enter: () => void seen.watch(`first ${at}`) } });
        useStates("a", { a: { enter: () => void seen.watch(`second ${at}`) } });
      });
      spawn();
      spawn();
      seen.actors[0]?.pause();
      seen.actors[0]?.pause();
      seen.actors[0]?.resume();
      expect(seen.heard).toEqual([
        "actor 0 dormant dormant true",
        "first 0 dormant dormant true",
        "second 0 dormant dormant true",
        "actor 0 active active false",
        "first 0 active active false",
        "second 0 active active false",
      ]);
    });
  });

  it("a state born in a pause", async () => {
    await withEngine(async ({ engine, useStates }) => {
      const seen = pauses();
      const machines: Array<{ go(state: "b"): void }> = [];
      const { spawn } = await actorOf(engine, "born-paused", () => {
        seen.keep();
        const enter = (): void => {
          seen.born("b");
          seen.watch("b");
        };
        machines.push(useStates("a", { a: {}, b: { enter } }));
      });
      spawn();
      seen.actors[0]?.pause();
      machines[0]?.go("b");
      seen.actors[0]?.resume();
      expect(seen.heard).toEqual(["b born dormant true", "b active active false"]);
    });
  });

  it("a scene wakes no paused state", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const seen = pauses();
      const { Actor } = await actorOf(engine, "paused-scene", () => {
        seen.keep();
        useStates("a", { a: { enter: () => void seen.watch("state") } });
      });
      const navigator = await level(engine, () => {
        const actors = useActor(Actor);
        return () => void actors.spawn();
      });
      await frames();
      seen.actors[0]?.pause();
      await navigator.push("Pause");
      await navigator.back();
      await navigator.push("House");
      await navigator.back();
      seen.actors[0]?.resume();
      const paused = seen.take();
      seen.actors[0]?.pause();
      await navigator.push("Pause");
      seen.actors[0]?.resume();
      const covered = seen.take();
      await navigator.back();
      expect([paused, covered, seen.take()]).toEqual([
        [
          "state dormant dormant true",
          "state covered covered true",
          "state dormant dormant true",
          "state asleep asleep true",
          "state dormant dormant true",
          "state active active false",
        ],
        ["state dormant dormant true", "state covered covered true"],
        ["state active active false"],
      ]);
    });
  });

  it("a game pause stays its own", async () => {
    await withEngine(async ({ engine, useStates }) => {
      const seen = pauses();
      const states: IGwenScope[] = [];
      let pings = 0;
      const { spawn } = await actorOf(engine, "own-pause", () => {
        seen.keep();
        const enter = (): void => {
          useHook("states:ping", () => void (pings += 1));
          current().pause();
          states.push(seen.watch("state"));
        };
        useStates("a", { a: { enter } });
      });
      spawn();
      const look = async (): Promise<unknown[]> => {
        await engine.hooks.callHook("states:ping");
        return [states[0]?.state, pings, seen.take()];
      };
      seen.actors[0]?.pause();
      seen.actors[0]?.resume();
      const after = await look();
      seen.actors[0]?.pause();
      states[0]?.resume();
      const during = await look();
      seen.actors[0]?.resume();
      expect([after, during, await look()]).toEqual([
        ["dormant", 0, []],
        ["dormant", 0, []],
        ["active", 1, ["state active active false"]],
      ]);
    });
  });

  it("an actor listener goes or ends", async () => {
    const results: unknown[] = [];
    for (const end of ["go", "despawn", "release"] as const) {
      await withEngine(async ({ engine, frames, useStates }) => {
        const seen = pauses();
        let act = (): void => {};
        const machines: Array<{ go(state: "b"): void }> = [];
        const state = (name: string): State => ({
          enter: () => {
            seen.born(name);
            seen.watch(name);
          },
          exit: () => void seen.heard.push(`exit ${name}`),
        });
        const factory = (): void => {
          seen.keep();
          seen.watch("actor", (to) => {
            if (to === "dormant") act();
          });
          machines.push(useStates("a", { a: state("a"), b: state("b") }));
        };
        if (end === "release") {
          const { pool } = await poolOf(engine, "actor-listener", factory);
          const id = pool.acquire();
          act = () => pool.release(id);
        } else {
          const { Actor, spawn } = await actorOf(engine, "actor-listener", factory);
          const id = spawn();
          act =
            end === "go"
              ? () => machines[0]?.go("b")
              : () => engine.run(() => Actor._plugin.despawn(id));
        }
        seen.take();
        seen.actors[0]?.pause();
        const paused = seen.take();
        await frames();
        seen.actors[0]?.resume();
        results.push([end, paused, seen.take()]);
      });
    }
    const dormant = "actor dormant dormant true";
    const active = "actor active active false";
    expect(results).toEqual([
      ["go", [dormant, "exit a", "b born dormant true"], [active, "b active active false"]],
      ["despawn", [dormant, "exit a"], []],
      ["release", [dormant, "a dormant dormant true"], ["exit a", active]],
    ]);
  });

  it("a state listener goes or ends", async () => {
    const results: unknown[] = [];
    for (const change of ["dormant", "active"] as const) {
      for (const end of ["go", "despawn", "release"] as const) {
        await withEngine(async ({ engine, frames, useStates }) => {
          const seen = pauses();
          let act = (): void => {};
          const machines: Array<{ go(state: "b"): void }> = [];
          const factory = (): void => {
            seen.keep();
            const a: State = {
              enter: () => {
                seen.watch("first", (to) => {
                  if (to === change) act();
                });
                seen.watch("second");
              },
              exit: () => void seen.heard.push("exit a"),
            };
            machines.push(useStates("a", { a, b: { enter: () => seen.born("b") } }));
          };
          if (end === "release") {
            const { pool } = await poolOf(engine, "state-listener", factory);
            const id = pool.acquire();
            act = () => pool.release(id);
          } else {
            const { Actor, spawn } = await actorOf(engine, "state-listener", factory);
            const id = spawn();
            act =
              end === "go"
                ? () => machines[0]?.go("b")
                : () => engine.run(() => Actor._plugin.despawn(id));
          }
          seen.actors[0]?.pause();
          if (change === "active") {
            seen.take();
            seen.actors[0]?.resume();
          }
          const told = seen.take();
          await frames();
          results.push([change, end, told, seen.take()]);
        });
      }
    }
    const dormant = "first dormant dormant true";
    const active = "first active active false";
    expect(results).toEqual([
      ["dormant", "go", [dormant, "exit a", "b born dormant true"], []],
      ["dormant", "despawn", [dormant, "exit a"], []],
      ["dormant", "release", [dormant, "second dormant dormant true"], ["exit a"]],
      ["active", "go", [active, "exit a", "b born active false"], []],
      ["active", "despawn", [active, "exit a"], []],
      ["active", "release", [active, "second active active false"], ["exit a"]],
    ]);
  });

  it("a listener that ends its state at the sleep ends the round", async () => {
    const results: unknown[] = [];
    for (const [scene, change] of [
      ["House", "asleep"],
      ["Pause", "covered"],
    ] as const) {
      for (const end of ["go", "despawn"] as const) {
        await withEngine(async ({ engine, frames, useStates }) => {
          const seen = pauses();
          const machines: Array<{ go(state: "b"): void }> = [];
          const ids: EntityId[] = [];
          let act = (): void => {};
          const { Actor } = await actorOf(engine, "halt-listener", () => {
            const a: State = {
              enter: () => {
                seen.watch("first", (to) => {
                  if (to === change) act();
                });
                seen.watch("second");
              },
              exit: () => void seen.heard.push("exit a"),
            };
            machines.push(useStates("a", { a, b: { enter: () => seen.born("b") } }));
          });
          act =
            end === "go"
              ? () => machines[0]?.go("b")
              : () => engine.run(() => ids.forEach((id) => Actor._plugin.despawn(id)));
          const navigator = await level(engine, () => {
            const actors = useActor(Actor);
            return () => void ids.push(actors.spawn());
          });
          await frames();
          await navigator.push(scene);
          results.push([change, end, seen.take()]);
        });
      }
    }
    expect(results).toEqual([
      ["asleep", "go", ["first asleep asleep true", "exit a", "b born asleep true"]],
      ["asleep", "despawn", ["first asleep asleep true", "exit a"]],
      ["covered", "go", ["first covered covered true", "exit a", "b born covered true"]],
      ["covered", "despawn", ["first covered covered true", "exit a"]],
    ]);
  });

  it("a pooled life hears its own pause", async () => {
    await withEngine(async ({ engine, frames, useStates }) => {
      const seen = pauses();
      let pauseInReset = false;
      const { pool } = await poolOf(engine, "pooled-pause", () => {
        const actor = seen.keep();
        onReset(() => {
          if (pauseInReset) actor.pause();
        });
        const enter = (): void => {
          seen.born("state");
          seen.watch("state");
        };
        useStates("a", { a: { enter } });
      });
      const id = pool.acquire();
      pool.release(id);
      await frames();
      seen.actors[0]?.resume();
      const ended = seen.take();
      pool.acquire();
      seen.actors[0]?.pause();
      seen.actors[0]?.resume();
      const next = seen.take();
      pool.release(id);
      await frames();
      seen.take();
      pauseInReset = true;
      pool.acquire();
      seen.actors[0]?.resume();
      expect([ended, next, seen.take()]).toEqual([
        ["state born active false"],
        ["state born active false", "state dormant dormant true", "state active active false"],
        ["state born dormant true", "state active active false"],
      ]);
    });
  });
});

const isKit = (value: object): value is GwenKit => "options" in value;

it("states exported, auto-imported", async () => {
  await loadUseStates();
  const rows: AutoImport[] = [];
  const kit = { options: {}, addAutoImports: (added: AutoImport[]) => rows.push(...added) };
  if (!isKit(kit)) return expect.fail("no kit");
  await actorModule.setup({}, kit);
  expect(rows.filter((row) => row.name === "useStates")).toEqual([
    { name: "useStates", from: "@gwenjs/core/actor" },
  ]);
});
