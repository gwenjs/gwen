/**
 * @file A rewritten handler holds the engine and the scene only while its parts run.
 * The source goes through the real pipeline and runs on real engines, entered with `startScenes`.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { SceneFactory } from "@gwenjs/core/scene";
import { startScenes } from "@gwenjs/core/bootstrap";
import { _engineSlot, _setCurrentScope } from "@gwenjs/kit";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { runPipeline } from "./helpers.js";

declare const __GWEN_DEV__: boolean;

const SOURCE = `
import { useEngine, withAsyncContext } from "@gwenjs/core";
import { defineScene, onEnter, onExit, onPreload } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";
import { getCurrentScope, GwenContextError } from "@gwenjs/kit";

const Run = defineStore("run", () => ({ owner: "" }), { scope: "scene" });

export const probe = {
  next: (): Promise<void> => Promise.resolve(),
  here: (_tag: string): void => {},
  take: (): void => {},
  go: (): Promise<unknown> => Promise.resolve(),
  boom: (): Promise<void> => {
    throw new Error("sync");
  },
};

function read(call: () => unknown): unknown {
  try {
    return call();
  } catch (error) {
    return error instanceof GwenContextError ? error.code : String(error);
  }
}

export function look(): readonly [unknown, unknown, string] {
  return [
    read(() => useEngine()),
    read(() => useStore(Run).owner),
    getCurrentScope() ? "scope" : "no-scope",
  ];
}

const own = (name: string): void => {
  useStore(Run).owner = name;
};

const thrown = (error: unknown): string => (error instanceof Error ? error.message : "other");

async function helper(): Promise<void> {
  await probe.next();
  probe.here("helper");
}

const Cave = defineScene("Cave", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    probe.here("one");
    await probe.next();
    probe.here("two");
    await probe.next();
    probe.here("three");
  });
});

const Tower = defineScene("Tower", () => {
  onEnter(async () => {
    own("Tower");
    await probe.next();
    probe.here("one");
    await probe.next();
    probe.here("two");
  });
});

const Blocks = defineScene("Blocks", () => {
  onEnter(async () => {
    own("Cave");
    try {
      await probe.next();
      probe.here("try");
    } finally {
      await probe.next();
      probe.here("finally");
    }
    for (let turn = 0; turn < 2; turn += 1) {
      await probe.next();
      probe.here("loop");
    }
    if (yes()) {
      await probe.next();
      probe.here("branch");
    }
    if (!yes()) await probe.next();
    else await probe.next();
    probe.here("else");
  });
});

const yes = (): boolean => true;

const Failing = defineScene("Failing", () => {
  onEnter(async () => {
    own("Cave");
    try {
      await probe.boom();
    } catch (error) {
      probe.here(thrown(error) + " first");
    }
    try {
      await probe.next();
    } catch (error) {
      probe.here(thrown(error) + " first");
    }
    await probe.next();
    try {
      await probe.next();
    } catch (error) {
      probe.here(thrown(error) + " later");
    }
    try {
      await probe.boom();
    } catch (error) {
      probe.here(thrown(error) + " later");
    }
    await probe.next();
    probe.here("after");
  });
});

const Helping = defineScene("Helping", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    await helper();
    probe.here("back");
  });
});

const Preloading = defineScene("Preloading", () => {
  onPreload(async () => {
    await probe.next();
    await probe.next();
    probe.here("preload");
  });
});

const Leaving = defineScene("Leaving", () => {
  onExit(async () => {
    await probe.next();
    await probe.next();
    probe.here("exit");
  });
});

const BadPreload = defineScene("BadPreload", () => {
  onPreload(async () => {
    await probe.next();
    await probe.next();
    probe.here("preload");
    throw new Error("after");
  });
});

const BadEnter = defineScene("BadEnter", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    await probe.next();
    probe.here("enter");
    throw new Error("after");
  });
});

const BadLeave = defineScene("BadLeave", () => {
  onExit(async () => {
    await probe.next();
    await probe.next();
    probe.here("exit");
    throw new Error("after");
  });
});

const Taking = defineScene("Taking", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    probe.take();
    await probe.next();
    probe.here("after");
  });
});

const Asking = defineScene("Asking", () => {
  onEnter(async () => {
    own("Cave");
    try {
      await probe.go();
    } catch (error) {
      probe.here(error instanceof Error && "code" in error ? String(error.code) : "other");
    }
    await probe.next();
    probe.here("next");
  });
});

const Plain = defineScene("Plain", () => {
  onEnter(() => {});
});

export const makeWrapped = (fail: boolean): (() => Promise<void>) =>
  withAsyncContext(async () => {
    await probe.next();
    await probe.next();
    probe.here("wrapped");
    if (fail) throw new Error("after");
  });

export const scenes = [
  Cave, Tower, Blocks, Failing, Helping, Preloading, Leaving,
  BadPreload, BadEnter, BadLeave, Taking, Asking, Plain,
];
`;

interface Game {
  readonly probe: {
    next: () => Promise<void>;
    here: (tag: string) => void;
    take: () => void;
    go: () => Promise<unknown>;
  };
  readonly look: () => readonly [unknown, unknown, string];
  readonly makeWrapped: (fail: boolean) => () => Promise<void>;
  readonly scenes: readonly SceneFactory[];
}

function isGame(value: unknown): value is Game {
  if (typeof value !== "object" || value === null) return false;
  if (!("probe" in value) || !("look" in value)) return false;
  if (!("makeWrapped" in value) || !("scenes" in value)) return false;
  return typeof value.look === "function" && Array.isArray(value.scenes);
}

type Engine = Awaited<ReturnType<typeof createEngine>>;
interface Gate {
  readonly resolve: () => void;
  readonly reject: () => void;
}

const NONE = "CORE:OUTSIDE_ENGINE_CONTEXT CORE:OUTSIDE_SCENE_CONTEXT no-scope";
const CAVE = "A Cave scope";
const testsRoot = fileURLToPath(new URL("../", import.meta.url));
const engines: Engine[] = [];
const dirs: string[] = [];

afterEach(async () => {
  _engineSlot.unset();
  _setCurrentScope(null);
  for (const engine of engines.splice(0)) await engine.stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function load(): Promise<Game> {
  const out = await runPipeline(SOURCE, { id: "/src/leak.ts", units: BUILT_IN_UNITS });
  if (out === null) throw new Error("pipeline returned null");
  const dir = mkdtempSync(join(testsRoot, "async-context-runtime-"));
  dirs.push(dir);
  const file = join(dir, "game.ts");
  writeFileSync(file, out.code);
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (!isGame(loaded)) throw new Error("runtime module is not the game");
  return loaded;
}

/** The game, its log, and the gates its handlers wait on. */
async function session() {
  const game = await load();
  const log: string[] = [];
  const gates: Gate[] = [];
  const names = new Map<unknown, string>();
  const label = (): string => {
    const [engine, store, scope] = game.look();
    return `${names.get(engine) ?? String(engine)} ${String(store)} ${scope}`;
  };
  game.probe.here = (tag) => void log.push(`${tag}: ${label()}`);
  game.probe.next = () =>
    new Promise<void>((resolve, reject) =>
      gates.push({ resolve: () => resolve(), reject: () => reject(new Error("rejected")) }),
    );

  async function engine(name: string): Promise<Engine> {
    _engineSlot.unset();
    _setCurrentScope(null);
    const made = await createEngine({ maxEntities: 32 });
    engines.push(made);
    names.set(made, name);
    return made;
  }

  const enter = (on: Engine, main: string): Promise<void> =>
    startScenes(
      on,
      (registry) => {
        for (const scene of game.scenes) registry.register(scene);
      },
      main,
    );

  const leave = async (on: Engine): Promise<unknown> => {
    const navigator = on.tryInject("scenes");
    if (navigator === undefined) throw new Error("no scenes navigator was provided");
    return navigator.replace("Plain");
  };

  /** Read from outside at each wait, then end that wait; `rejected` are the waits that fail. */
  async function drive(running: Promise<unknown>, rejected: readonly number[] = []) {
    const done = running.then(
      () => "ok",
      () => "thrown",
    );
    for (let wait = 0; ; wait += 1) {
      await tick();
      const gate = gates.shift();
      if (gate === undefined) break;
      log.push(`wait: ${label()}`);
      if (rejected.includes(wait)) gate.reject();
      else gate.resolve();
    }
    const outcome = await done;
    log.push(`${outcome}: ${label()}`);
  }

  return { game, log, gates, label, engine, enter, leave, drive };
}

/** Each tag read while its part runs, with `NONE` read at the wait before it. */
function parts(tags: readonly string[], held = CAVE): string[] {
  return tags.flatMap((tag) => [`wait: ${NONE}`, `${tag}: ${held}`]);
}

it("later awaits", async () => {
  const { log, engine, enter, drive } = await session();
  await drive(enter(await engine("A"), "Cave"));
  expect(log).toEqual([...parts(["one", "two", "three"]), `ok: ${NONE}`]);
});

it("blocks", async () => {
  const { log, engine, enter, drive } = await session();
  await drive(enter(await engine("A"), "Blocks"));
  expect(log).toEqual([
    ...parts(["try", "finally", "loop", "loop", "branch", "else"]),
    `ok: ${NONE}`,
  ]);
});

it("failed await", async () => {
  const { log, engine, enter, drive } = await session();
  await drive(enter(await engine("A"), "Failing"), [0, 2]);
  expect(log).toEqual([
    `sync first: ${CAVE}`,
    `wait: ${NONE}`,
    `rejected first: ${CAVE}`,
    `wait: ${NONE}`,
    `wait: ${NONE}`,
    `rejected later: ${CAVE}`,
    `sync later: ${CAVE}`,
    ...parts(["after"]),
    `ok: ${NONE}`,
  ]);
});

it("timer", async () => {
  const { gates, label, engine, enter, drive } = await session();
  const running = enter(await engine("A"), "Cave");
  await tick();
  gates.shift()?.resolve();
  await tick();
  const fired = await new Promise<string>((resolve) => setTimeout(() => resolve(label()), 0));
  await drive(running);
  expect(fired).toBe(NONE);
});

it("plain helper", async () => {
  const { log, engine, enter, drive } = await session();
  await drive(enter(await engine("A"), "Helping"));
  expect(log).toEqual([
    `wait: ${NONE}`,
    `wait: ${NONE}`,
    `helper: ${NONE}`,
    `back: ${CAVE}`,
    `ok: ${NONE}`,
  ]);
});

/** Each handler alone on its own engine, until it ended or threw. */
async function handlers(scenes: {
  readonly preload: string;
  readonly enter: string;
  readonly exit: string;
  readonly fail: boolean;
}) {
  const run = await session();
  await run.drive(run.enter(await run.engine("A"), scenes.preload));
  await run.drive(run.enter(await run.engine("A"), scenes.enter));
  const exiting = await run.engine("A");
  await run.enter(exiting, scenes.exit);
  await run.drive(run.leave(exiting));
  const wrapping = await run.engine("A");
  const wrapped = wrapping.run(() => run.game.makeWrapped(scenes.fail));
  await run.drive(wrapped());
  return run.log;
}

/** The parts that ran, and what was read once each handler ended. */
function summary(log: readonly string[]) {
  return {
    ran: log.flatMap((line) => /^(preload|one|two|enter|exit|wrapped):/.exec(line)?.[1] ?? []),
    // Not the reads at a wait: the hook dispatcher holds the engine while `onPreload` waits.
    ended: log.flatMap((line) => /^(?:ok|thrown): (.*)$/.exec(line)?.[1] ?? []),
  };
}

it("ended", async () => {
  const log = await handlers({
    preload: "Preloading",
    enter: "Tower",
    exit: "Leaving",
    fail: false,
  });
  expect(summary(log)).toEqual({
    ran: ["preload", "one", "two", "exit", "wrapped"],
    ended: [NONE, NONE, NONE, NONE],
  });
});

it("thrown", async () => {
  const log = await handlers({
    preload: "BadPreload",
    enter: "BadEnter",
    exit: "BadLeave",
    fail: true,
  });
  expect(summary(log)).toEqual({
    ran: ["preload", "enter", "exit", "wrapped"],
    ended: [NONE, NONE, NONE, NONE],
  });
});

it("engine set inside", async () => {
  const { game, log, engine, enter, drive } = await session();
  const other = await engine("B");
  const first = await engine("A");
  game.probe.take = () => other.activate();
  await drive(enter(first, "Taking"));
  const taken = "B CORE:OUTSIDE_SCENE_CONTEXT no-scope";
  expect(log).toEqual([`wait: ${NONE}`, `wait: ${taken}`, `after: ${CAVE}`, `ok: ${taken}`]);
});

it("two engines", async () => {
  const { log, gates, engine, enter, drive } = await session();
  const first = await engine("A");
  const second = await engine("B");
  // B starts once A waits inside `onEnter`: the two handlers then interleave.
  const one = enter(first, "Cave");
  await tick();
  await drive(Promise.all([one, enter(second, "Tower")]));
  expect(log).toEqual([
    `wait: ${NONE}`,
    `one: ${CAVE}`,
    `wait: ${NONE}`,
    "one: B Tower scope",
    `wait: ${NONE}`,
    `two: ${CAVE}`,
    `wait: ${NONE}`,
    "two: B Tower scope",
    `wait: ${NONE}`,
    `three: ${CAVE}`,
    `ok: ${NONE}`,
  ]);

  // Both started in the same turn: each part still reads its own engine and store.
  log.length = 0;
  const third = await engine("A");
  const fourth = await engine("B");
  await drive(Promise.all([enter(third, "Cave"), enter(fourth, "Tower")]));
  expect(gates).toEqual([]);
  expect(log.filter((line) => /^(one|two|three):/.test(line))).toEqual([
    `one: ${CAVE}`,
    "one: B Tower scope",
    `two: ${CAVE}`,
    "two: B Tower scope",
    `three: ${CAVE}`,
  ]);
});

/** A real collection: the vite suite has no `--expose-gc`. */
function collector(): () => void {
  setFlagsFromString("--expose-gc");
  const gc: unknown = runInNewContext("gc");
  if (typeof gc !== "function") throw new Error("no gc");
  return () => void gc();
}

/** Enters `main` on a fresh engine and stops it. Nothing here keeps the engine. */
async function entered(game: Game, main: string): Promise<WeakRef<object>> {
  const engine = await createEngine({ maxEntities: 32 });
  try {
    await startScenes(
      engine,
      (registry) => {
        for (const scene of game.scenes) registry.register(scene);
      },
      main,
    );
  } finally {
    await engine.stop();
  }
  return new WeakRef(engine);
}

it("collected", async () => {
  const game = await load();
  game.probe.next = tick;
  const twice = await entered(game, "Tower");
  // Dev keeps a stopped navigation until another one is made (scene-hot.ts).
  await entered(game, "Plain");
  const gc = collector();
  for (let turn = 0; turn < 20 && twice.deref() !== undefined; turn += 1) {
    await tick();
    gc();
  }
  expect(twice.deref() === undefined).toBe(true);
});

it.runIf(__GWEN_DEV__)("awaited navigation", async () => {
  const { game, log, engine, enter, drive } = await session();
  const first = await engine("A");
  const navigator = () => {
    const found = first.tryInject("scenes");
    if (found === undefined) throw new Error("no scenes navigator was provided");
    return found;
  };
  game.probe.go = () => navigator().replace("Plain");
  await drive(enter(first, "Asking"));
  expect(log).toEqual([
    `CORE:SCENE_NAV_AWAIT_IN_HANDLER: ${CAVE}`,
    ...parts(["next"]),
    `ok: ${NONE}`,
  ]);
});
