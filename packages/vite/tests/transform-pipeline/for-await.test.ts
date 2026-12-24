/**
 * @file `for await` in a rewritten handler: the body and the code after the loop have the
 * context, the waits of the loop do not. The real pipeline, on real engines.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { SceneFactory } from "@gwenjs/core/scene";
import { startScenes } from "@gwenjs/core/bootstrap";
import { _engineSlot, _setCurrentScope } from "@gwenjs/kit";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { runPipeline } from "./helpers.js";

const SOURCE = `
import { useEngine, withAsyncContext } from "@gwenjs/core";
import { defineScene, onEnter, onExit, onPreload } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";
import { getCurrentScope, GwenContextError } from "@gwenjs/kit";

const Run = defineStore("run", () => ({ owner: "" }), { scope: "scene" });

export const probe = {
  next: (): Promise<void> => Promise.resolve(),
  here: (_tag: string): void => {},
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

const said = (error: unknown): string => (error instanceof Error ? error.message : "other");
const yes = (): boolean => true;

async function* two(): AsyncGenerator<number> {
  await probe.next();
  yield 1;
  await probe.next();
  yield 2;
}

async function* gated(): AsyncGenerator<number> {
  try {
    await probe.next();
    yield 1;
    yield 2;
  } finally {
    probe.here("source return");
    await probe.next();
  }
}

async function* failing(): AsyncGenerator<number> {
  await probe.next();
  throw new Error("rejected");
}

const boom = (): number[] => {
  throw new Error("bad iterable");
};
const load = async (): Promise<AsyncGenerator<number>> => {
  await probe.next();
  return two();
};
const value = (n: number): Promise<number> => probe.next().then(() => n);
const note = (_n: number): Promise<void> => probe.next();
const none: number[] = [];

const Cave = defineScene("Cave", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of two()) {
      probe.here("body " + n);
    }
    probe.here("after");
  });
});

const Tower = defineScene("Tower", () => {
  onEnter(async () => {
    own("Tower");
    for await (const n of two()) {
      probe.here("body " + n);
    }
    probe.here("after");
  });
});

const Preloading = defineScene("Preloading", () => {
  onPreload(async () => {
    for await (const n of two()) {
      probe.here("body " + n);
    }
    probe.here("after");
  });
});

const Leaving = defineScene("Leaving", () => {
  onExit(async () => {
    for await (const n of two()) {
      probe.here("body " + n);
    }
    probe.here("after");
  });
});

const Later = defineScene("Later", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    for await (const n of two()) probe.here("body " + n);
  });
});

const Breaking = defineScene("Breaking", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    for await (const n of gated()) {
      break;
    }
    probe.here("after");
  });
});

const Returning = defineScene("Returning", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    for await (const n of gated()) {
      return;
    }
  });
});

const Throwing = defineScene("Throwing", () => {
  onEnter(async () => {
    own("Cave");
    await probe.next();
    try {
      for await (const n of gated()) {
        throw new Error("out");
      }
    } catch (error) {
      probe.here(said(error));
    }
  });
});

const Nested = defineScene("Nested", () => {
  onEnter(async () => {
    own("Cave");
    outer: for await (const a of two()) {
      for await (const b of two()) {
        probe.here("in " + a + b);
        if (a === 1) continue outer;
        break;
      }
      probe.here("out " + a);
    }
    probe.here("after");
  });
});

const BodyReturn = defineScene("BodyReturn", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of two()) {
      probe.here("body " + n);
      return;
    }
  });
});

const BodyThrow = defineScene("BodyThrow", () => {
  onEnter(async () => {
    own("Cave");
    try {
      for await (const n of two()) {
        probe.here("body " + n);
        throw new Error("out");
      }
    } catch (error) {
      probe.here(said(error));
    }
  });
});

const Rejecting = defineScene("Rejecting", () => {
  onEnter(async () => {
    own("Cave");
    try {
      for await (const n of failing()) probe.here("never");
    } catch (error) {
      probe.here(said(error));
    }
    await probe.next();
    try {
      for await (const n of boom()) probe.here("never");
    } catch (error) {
      probe.here(said(error));
    }
  });
});

const Promised = defineScene("Promised", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of [value(1), value(2)]) probe.here("value " + n);
  });
});

const Empty = defineScene("Empty", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of none) probe.here("never");
    probe.here("after");
  });
});

const Loading = defineScene("Loading", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of await load()) probe.here("body " + n);
    probe.here("after");
  });
});

const Choosing = defineScene("Choosing", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of yes() ? await load() : await load()) probe.here("body " + n);
    probe.here("after");
  });
});

const Shaped = defineScene("Shaped", () => {
  onEnter(async () => {for await (const n of two()) { own("Cave"); probe.here("first " + n); }
    if (yes()) for await (const n of two()) probe.here("if " + n);
    else probe.here("else");
    for await (const n of two()) await note(n)
    probe.here("after");
  });
});

const Bad = defineScene("Bad", () => {
  onEnter(async () => {
    own("Cave");
    for await (const n of two()) {
      probe.here("body " + n);
      throw new Error("after");
    }
  });
});

const Plain = defineScene("Plain", () => {
  onEnter(() => {});
});

export const makeWrapped = (): (() => Promise<void>) =>
  withAsyncContext(async () => {
    for await (const n of two()) {
      probe.here("body " + n);
    }
    probe.here("after");
  });

export const scenes = [
  Cave, Tower, Preloading, Leaving, Later, Breaking, Returning, Throwing, Nested,
  BodyReturn, BodyThrow, Rejecting, Promised, Empty, Loading, Choosing, Shaped, Bad, Plain,
];
`;

interface Game {
  readonly probe: { next: () => Promise<void>; here: (tag: string) => void };
  readonly look: () => readonly [unknown, unknown, string];
  readonly makeWrapped: () => () => Promise<void>;
  readonly scenes: readonly SceneFactory[];
}

function isGame(loaded: unknown): loaded is Game {
  if (typeof loaded !== "object" || loaded === null) return false;
  if (!("probe" in loaded) || !("look" in loaded)) return false;
  if (!("makeWrapped" in loaded) || !("scenes" in loaded)) return false;
  return typeof loaded.look === "function" && Array.isArray(loaded.scenes);
}

type Engine = Awaited<ReturnType<typeof createEngine>>;

const NO_SCENE = "CORE:OUTSIDE_SCENE_CONTEXT";
const NONE = `CORE:OUTSIDE_ENGINE_CONTEXT ${NO_SCENE} no-scope`;
const CAVE = "A Cave scope";
const TOWER = "B Tower scope";
const WAIT = `wait: ${NONE}`;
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
  const out = await runPipeline(SOURCE, { id: "/src/loops.ts", units: BUILT_IN_UNITS });
  if (out === null) throw new Error("pipeline returned null");
  const dir = mkdtempSync(join(testsRoot, "async-context-runtime-"));
  dirs.push(dir);
  const file = join(dir, "game.ts");
  writeFileSync(file, out.code);
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (!isGame(loaded)) throw new Error("runtime module is not the game");
  return loaded;
}

/** The game, its log, and the gates its handlers and sources wait on. */
async function session() {
  const game = await load();
  const log: string[] = [];
  const gates: (() => void)[] = [];
  const names = new Map<unknown, string>();
  const label = (): string => {
    const [engine, store, scope] = game.look();
    return `${names.get(engine) ?? String(engine)} ${String(store)} ${scope}`;
  };
  game.probe.here = (tag) => void log.push(`${tag}: ${label()}`);
  game.probe.next = () => new Promise<void>((resolve) => gates.push(resolve));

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

  /** Read from outside at each wait, then end that wait. */
  async function drive(running: Promise<unknown>): Promise<string[]> {
    const done = running.then(
      () => "ok",
      () => "thrown",
    );
    for (;;) {
      await tick();
      const gate = gates.shift();
      if (gate === undefined) break;
      log.push(`wait: ${label()}`);
      gate();
    }
    const outcome = await done;
    log.push(`${outcome}: ${label()}`);
    return log.splice(0);
  }

  return { game, gates, engine, enter, drive };
}

/** Enters `main` on a fresh engine named `A` and drives it to its end. */
async function played(main: string): Promise<string[]> {
  const run = await session();
  return run.drive(run.enter(await run.engine("A"), main));
}

/** Each tag read while its part runs, with `NONE` read at the wait before it. */
function parts(tags: readonly string[], held = CAVE): string[] {
  return tags.flatMap((tag) => [WAIT, `${tag}: ${held}`]);
}

const LOOPED = [...parts(["body 1", "body 2"]), `after: ${CAVE}`, `ok: ${NONE}`];

it("body", async () => {
  const entered = await played("Cave");
  const preloaded = await played("Preloading");

  const run = await session();
  const exiting = await run.engine("A");
  await run.enter(exiting, "Leaving");
  const navigator = exiting.tryInject("scenes");
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  const left = await run.drive(navigator.replace("Plain"));

  const wrapping = await run.engine("A");
  const wrapped = wrapping.run(() => run.game.makeWrapped());
  const called = await run.drive(wrapped());

  // `onExit` has no scene scope, neither after an `await`; `withAsyncContext` here is outside a
  // scene. The hook dispatcher holds the engine while `onPreload` waits.
  const reads = (held: string, waiting = NONE): string[] => [
    `wait: ${waiting}`,
    `body 1: ${held}`,
    `wait: ${waiting}`,
    `body 2: ${held}`,
    `after: ${held}`,
    `ok: ${NONE}`,
  ];
  expect({ entered, preloaded, left, called }).toEqual({
    entered: LOOPED,
    preloaded: reads(`A ${NO_SCENE} no-scope`, `A ${NO_SCENE} no-scope`),
    left: reads(`A ${NO_SCENE} no-scope`),
    called: reads(`A ${NO_SCENE} no-scope`),
  });
});

it("timer", async () => {
  const fired: unknown[] = [];
  // The second wait of each: the second value, or the first one after an earlier `await`.
  for (const main of ["Cave", "Later"]) {
    const run = await session();
    const running = run.enter(await run.engine("A"), main);
    await tick();
    run.gates.shift()?.();
    await tick();
    fired.push(await new Promise((resolve) => setTimeout(() => resolve(run.game.look()[1]), 0)));
    await run.drive(running);
  }
  expect(fired).toEqual([NO_SCENE, NO_SCENE]);
});

it("end", async () => {
  // The earlier `await`, the next value, then the end of the iterator.
  const ending = [WAIT, WAIT, `source return: ${NONE}`, WAIT];
  expect([await played("Breaking"), await played("Returning"), await played("Throwing")]).toEqual([
    [...ending, `after: ${CAVE}`, `ok: ${NONE}`],
    [...ending, `ok: ${NONE}`],
    [...ending, `out: ${CAVE}`, `ok: ${NONE}`],
  ]);
});

it("labels", async () => {
  expect(await played("Nested")).toEqual([
    WAIT,
    ...parts(["in 11"]),
    WAIT,
    ...parts(["in 21"]),
    `out 2: ${CAVE}`,
    `after: ${CAVE}`,
    `ok: ${NONE}`,
  ]);
});

it("exits", async () => {
  expect([await played("BodyReturn"), await played("BodyThrow")]).toEqual([
    [...parts(["body 1"]), `ok: ${NONE}`],
    [...parts(["body 1"]), `out: ${CAVE}`, `ok: ${NONE}`],
  ]);
});

it("rejects", async () => {
  expect(await played("Rejecting")).toEqual([
    ...parts(["rejected"]),
    ...parts(["bad iterable"]),
    `ok: ${NONE}`,
  ]);
});

it("sources", async () => {
  expect([await played("Promised"), await played("Empty")]).toEqual([
    [...parts(["value 1", "value 2"]), `ok: ${NONE}`],
    [`after: ${CAVE}`, `ok: ${NONE}`],
  ]);
});

it("iterable", async () => {
  // The first wait is the `await` of the iterable itself.
  const loaded = [WAIT, ...LOOPED];
  expect([await played("Loading"), await played("Choosing")]).toEqual([loaded, loaded]);
});

it("shapes", async () => {
  expect(await played("Shaped")).toEqual([
    ...parts(["first 1", "first 2", "if 1", "if 2"]),
    WAIT,
    WAIT,
    WAIT,
    WAIT,
    `after: ${CAVE}`,
    `ok: ${NONE}`,
  ]);
});

it("engines", async () => {
  const run = await session();
  const first = await run.engine("A");
  const second = await run.engine("B");
  const one = run.enter(first, "Cave");
  await tick();
  const both = await run.drive(Promise.all([one, run.enter(second, "Tower")]));
  const failed = await run.drive(run.enter(await run.engine("A"), "Bad"));
  expect({ both, failed }).toEqual({
    both: [
      ...parts(["body 1"]),
      ...parts(["body 1"], TOWER),
      ...parts(["body 2"]),
      `after: ${CAVE}`,
      ...parts(["body 2"], TOWER),
      `after: ${TOWER}`,
      `ok: ${NONE}`,
    ],
    failed: [...parts(["body 1"]), `thrown: ${NONE}`],
  });
});

const handler = (body: string): string =>
  `import { onEnter } from "@gwenjs/core/scene";\n\nonEnter(async () => {\n  ${body}\n});\n`;
const LOOP = handler("for await (const item of items()) use(item);");
const TWO_LOOPS = handler("for await (const a of as()) use(a);\n  for await (const b of bs()) {}");

/** The code the build writes, or `null` when it leaves `source` as it is. */
async function written(source: string): Promise<string | null> {
  const result = await runPipeline(source, { id: "/src/handler.ts", units: BUILT_IN_UNITS });
  return result?.code ?? null;
}

it("once", async () => {
  const loop = (await written(LOOP)) ?? LOOP;
  expect({
    wrapped: loop.includes("__each(items(), __leave)"),
    plain: await written(handler("for (const item of items()) use(item);")),
    again: await written(loop),
  }).toEqual({ wrapped: true, plain: null, again: null });
});

it("import", async () => {
  const helper = 'import { asyncEach as __each } from "@gwenjs/core/bootstrap";';
  const imports = async (source: string): Promise<number> =>
    ((await written(source)) ?? source).split(helper).length - 1;
  const awaited = handler("await load();\n  for (const item of items()) use(item);");
  expect([
    await imports(LOOP),
    await imports(TWO_LOOPS),
    ((await written(awaited)) ?? awaited).includes("asyncEach"),
  ]).toEqual([1, 1, false]);
});
