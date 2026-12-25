/**
 * @file `await using` in a rewritten handler: nothing is current in a release nor while it waits,
 * the code after it has the context. The real pipeline, on real engines. vitest lowers it.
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

const HEAD = `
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

/** The release reads its context in its synchronous start, then waits. */
const opened = (tag: string) => ({
  tag,
  [Symbol.asyncDispose]() {
    probe.here("release " + tag);
    return probe.next();
  },
});
const syncOpened = (tag: string) => ({
  [Symbol.dispose]() {
    probe.here("release " + tag);
  },
});
const breaking = (tag: string) => ({
  [Symbol.asyncDispose]() {
    probe.here("release " + tag);
    return probe.next().then(() => {
      throw new Error("bad release");
    });
  },
});
const load = async (tag: string) => {
  await probe.next();
  return opened(tag);
};
const rejected = async () => {
  await probe.next();
  throw new Error("rejected");
};
const boom = () => {
  throw new Error("sync");
};
const yes = (): boolean => true;
const pair = () => [opened("1"), opened("2")];
const trio = () => [opened("1"), opened("2"), opened("3")];
async function* stream(items = pair()) {
  yield* items;
}
/** Reads its context at each pull, and when it ends or is closed. */
function* pulled() {
  try { for (const n of ["1", "2"]) { probe.here("pull " + n); yield opened(n); } }
  finally { probe.here("closed"); }
}
`;

interface Case {
  /** The statements of the handler. */
  readonly body: string;
  /** What is read while it runs, when nothing was awaited before the body. */
  readonly log: readonly string[];
}

const NONE = "CORE:OUTSIDE_ENGINE_CONTEXT CORE:OUTSIDE_SCENE_CONTEXT no-scope";
const WAIT = `wait: ${NONE}`;
/** A tag read in a part of the handler. */
const at = (tag: string): string => `${tag}: A Cave scope`;
/** A release: nothing current when it starts, nothing while it waits. */
const released = (tag: string): string[] => [`release ${tag}: ${NONE}`, WAIT];
const turn = (tag: string): string[] => [at(`turn ${tag}`), ...released(tag)];
const after = (...log: string[]): string[] => [...log, at("after")];

/** Each case, then its twin that awaits once before the same body. */
const twins = (cases: Readonly<Record<string, Case>>): [string, Case][] =>
  Object.entries(cases).flatMap(([name, { body, log }]): [string, Case][] => [
    [name, { body, log }],
    [`${name}Later`, { body: `await probe.next();\n${body}`, log: [WAIT, ...log] }],
  ]);

/** Where the handler of a case is written. */
type Place = "onEnter" | "self.onEnter" | "onExit" | "onPreload" | "withAsyncContext";

function declared(place: Place, name: string, body: string): string {
  if (place === "withAsyncContext") {
    return `const ${name}Run = () => withAsyncContext(async () => {\n${body}\n});`;
  }
  const owned = place.endsWith("onEnter") ? ` own("Cave");` : "";
  const self = place === "self.onEnter" ? "self" : "";
  return `const ${name}Scene = defineScene("${name}", (${self}) => { ${place}(async () => {${owned}\n${body}\n}); });`;
}

/** A module of one handler per case, inline in `place`. */
function moduleOf(cases: readonly [string, Case][], place: Place): string {
  const handlers = cases.map(([name, { body }]) => declared(place, name, body));
  const runs = place === "withAsyncContext";
  const listed = cases.map(([name]) => (runs ? `${name}: ${name}Run` : `${name}Scene`)).join(", ");
  const scenes = `const Plain = defineScene("Plain", () => {});
export const scenes = [Plain, ${runs ? "" : listed}];
export const runs = {${runs ? listed : ""}};`;
  return `${HEAD}${handlers.join("\n")}\n${scenes}\n`;
}

interface Game {
  readonly probe: { next: () => Promise<void>; here: (tag: string) => void };
  readonly look: () => readonly [unknown, unknown, string];
  readonly scenes: readonly SceneFactory[];
  readonly runs: Readonly<Record<string, () => () => Promise<void>>>;
}

function isGame(loaded: unknown): loaded is Game {
  if (typeof loaded !== "object" || loaded === null) return false;
  if (!("probe" in loaded) || !("look" in loaded)) return false;
  if (!("scenes" in loaded) || !("runs" in loaded)) return false;
  return typeof loaded.look === "function" && Array.isArray(loaded.scenes);
}

type Engine = Awaited<ReturnType<typeof createEngine>>;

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

/** The code the build writes, or `null` when it leaves `source` as it is. */
async function written(source: string): Promise<string | null> {
  const result = await runPipeline(source, { id: "/src/using.ts", units: BUILT_IN_UNITS });
  return result?.code ?? null;
}

/** Plays each case and its twin on its own engine; what was read, and what should have been. */
async function played(cases: Readonly<Record<string, Case>>, place: Place = "onEnter") {
  const all = twins(cases);
  const dir = mkdtempSync(join(testsRoot, "async-context-runtime-"));
  dirs.push(dir);
  const file = join(dir, "game.ts");
  const source = moduleOf(all, place);
  writeFileSync(file, (await written(source)) ?? source);
  const game: unknown = await import(pathToFileURL(file).href);
  if (!isGame(game)) throw new Error("runtime module is not the game");

  const log: string[] = [];
  const gates: (() => void)[] = [];
  const names = new Map<unknown, string>();
  const label = (): string => {
    const [engine, store, scope] = game.look();
    return `${names.get(engine) ?? String(engine)} ${String(store)} ${scope}`;
  };
  game.probe.here = (tag) => void log.push(`${tag}: ${label()}`);
  game.probe.next = () => new Promise<void>((resolve) => gates.push(resolve));

  const read: Record<string, string[]> = {};
  for (const [name] of all) {
    _engineSlot.unset();
    _setCurrentScope(null);
    const engine = await createEngine({ maxEntities: 32 });
    engines.push(engine);
    names.set(engine, "A");
    const enter = (main: string): Promise<void> =>
      startScenes(
        engine,
        (registry) => {
          for (const scene of game.scenes) registry.register(scene);
        },
        main,
      );
    const run = async (): Promise<void> => {
      if (place === "withAsyncContext") {
        const made = game.runs[name];
        if (made === undefined) throw new Error(`no handler ${name}`);
        return engine.run(made)();
      }
      if (place !== "onExit") return enter(name);
      await enter(name);
      const navigator = engine.tryInject("scenes");
      if (navigator === undefined) throw new Error("no scenes navigator was provided");
      await navigator.replace("Plain");
    };
    const done = run().then(
      () => "ok",
      () => "thrown",
    );
    // Read from outside at each wait, then end that wait.
    for (;;) {
      await tick();
      const gate = gates.shift();
      if (gate === undefined) break;
      log.push(`wait: ${label()}`);
      gate();
    }
    const outcome = await done;
    log.push(`${outcome}: ${label()}`);
    read[name] = log.splice(0);
  }
  const expected = Object.fromEntries(
    all.map(([name, { log: parts }]) => [name, [...parts, `ok: ${NONE}`]]),
  );
  return { read, expected };
}

it("release", async () => {
  const { read, expected } = await played({
    block: {
      body: `{ await using a = opened("a"); probe.here("body"); }\nprobe.here("after");`,
      log: after(at("body"), ...released("a")),
    },
    direct: {
      body: `await using a = opened("a");\nprobe.here("body");`,
      log: [at("body"), ...released("a")],
    },
    directTwo: {
      body: `await using a = opened("a"), b = opened("b");\nprobe.here("body");`,
      log: [at("body"), ...released("b"), ...released("a")],
    },
    nested: {
      body: `{ await using a = opened("a"); { await using b = opened("b"); probe.here("inner"); } probe.here("outer"); }\nprobe.here("after");`,
      log: after(at("inner"), ...released("b"), at("outer"), ...released("a")),
    },
  });
  expect(read).toEqual(expected);
});

it("block exits", async () => {
  const { read, expected } = await played({
    two: {
      body: `{ await using a = opened("a"), b = opened("b"); probe.here("body"); }\nprobe.here("after");`,
      log: after(at("body"), ...released("b"), ...released("a")),
    },
    returned: {
      body: `{ await using a = opened("a"); if (yes()) return; await using b = opened("b"); probe.here("never"); }`,
      log: released("a"),
    },
    broken: {
      body: `for (const n of ["1", "2"]) { await using a = opened(n); if (n === "1") break; }\nprobe.here("after");`,
      log: after(...released("1")),
    },
    continued: {
      body: `for (const n of ["1", "2"]) { await using a = opened(n); if (n === "1") continue; probe.here("turn " + n); }\nprobe.here("after");`,
      log: after(...released("1"), ...turn("2")),
    },
    thrown: {
      body: `try { await using a = opened("a"); throw new Error("out"); } catch { probe.here("caught"); }`,
      log: [...released("a"), at("caught")],
    },
    badRelease: {
      body: `try { await using a = breaking("a"); probe.here("body"); } catch { probe.here("caught"); }`,
      log: [at("body"), ...released("a"), at("caught")],
    },
    syncOnly: {
      body: `{ await using a = syncOpened("a"); probe.here("body"); }\nprobe.here("after");`,
      log: after(at("body"), `release a: ${NONE}`),
    },
    nothing: {
      body: `{ await using a = null; probe.here("body"); }\nprobe.here("after");`,
      log: after(at("body")),
    },
    awaited: {
      body: `{ await using a = await load("a"); probe.here("body"); }\nprobe.here("after");`,
      log: after(WAIT, at("body"), ...released("a")),
    },
    failingSecond: {
      body: `try { await using a = opened("a"), b = boom(); } catch { probe.here("caught"); }`,
      log: [...released("a"), at("caught")],
    },
    rejectingSecond: {
      body: `try { await using a = opened("a"), b = await rejected(); } catch { probe.here("caught"); }`,
      log: [WAIT, ...released("a"), at("caught")],
    },
  });
  expect(read).toEqual(expected);
});

it("loop heads", async () => {
  const both = [...turn("1"), ...turn("2")];
  /** The first item is left by `continue`, the second ends the loop by `break`. */
  const left = [...released("1"), ...turn("2")];
  const skipped = `if (x.tag === "1") continue; probe.here("turn " + x.tag); break;`;
  const labelled = `for (;;) { if (x.tag === "1") continue outer; probe.here("turn " + x.tag); break outer; }`;
  const bareLabelled = `if (x.tag === "1") continue outer; else probe.here("turn " + x.tag);`;
  const thrown = `{ probe.here("turn " + x.tag); throw new Error("out"); }`;
  const inner = `{ await using y = opened("y" + x.tag); probe.here("turn " + x.tag); }`;
  const nested = ["1", "2"].flatMap((tag) => [
    at(`turn ${tag}`),
    ...released(`y${tag}`),
    ...released(tag),
  ]);
  /** The same turns under `for` and under `for await`, braced or not, labelled. */
  const turns = (kind: string, head: string, source: (items: string) => string) => {
    const loop = (items: string, body: string, label = ""): Case["body"] =>
      `${label}${head} (await using x of ${source(items)}) ${body}\nprobe.here("after");`;
    const cases: Record<string, Case> = {
      "": { body: loop("pair()", `{ probe.here("turn " + x.tag); }`), log: after(...both) },
      Bare: { body: loop("pair()", `probe.here("turn " + x.tag);`), log: after(...both) },
      None: { body: loop("[]", `probe.here("never");`), log: after() },
      Exits: { body: loop("trio()", `{ ${skipped} }`), log: after(...left) },
      Label: { body: loop("trio()", `{ ${labelled} }`, "outer: "), log: after(...left) },
      BareLabel: { body: loop("pair()", bareLabelled, "outer: "), log: after(...left) },
      Thrown: {
        body: `try { ${head} (await using x of ${source("pair()")}) ${thrown} } catch { probe.here("caught"); }`,
        log: [...turn("1"), at("caught")],
      },
      Nested: { body: loop("pair()", inner), log: after(...nested) },
    };
    return Object.fromEntries(Object.entries(cases).map(([name, run]) => [kind + name, run]));
  };
  /** A `for (;;)` releases once, when it ends. */
  const once = (loop: string): string => `let n = 0;\n${loop}\nprobe.here("after");`;
  const opening = `for (await using x = opened("x");`;
  const two = after(at("turn 0"), at("turn 1"), ...released("x"));
  const run = (head: string, body = `probe.here("turn " + x.tag);`): string =>
    `${head}) ${body}\nprobe.here("after");`;
  const all = after(at("pull 1"), ...turn("1"), at("pull 2"), ...turn("2"), at("closed"));
  const heads: Readonly<Record<string, Case>> = {
    source: { body: run("for (await using x of pulled()"), log: all },
    sourceEach: { body: run("for await (await using x of stream(pulled())"), log: all },
    sourceLeft: {
      body: run("for (await using x of pulled()", "break;"),
      log: after(at("pull 1"), ...released("1"), at("closed")),
    },
    ...turns("of", "for", (items) => items),
    ...turns("each", "for await", (items) => `stream(${items})`),
    branch: {
      body: `if (yes()) for (await using x of pair()) probe.here("turn " + x.tag);\nelse probe.here("never");\nprobe.here("after");`,
      log: after(...both),
    },
    init: { body: once(`${opening} n < 2; n += 1) { probe.here("turn " + n); }`), log: two },
    initBare: { body: once(`${opening} n < 2; n += 1) probe.here("turn " + n);`), log: two },
    initNone: {
      body: once(`${opening} !yes(); ) probe.here("never");`),
      log: after(...released("x")),
    },
    initLabel: {
      body: once(
        `outer: ${opening} ; n += 1) { if (n === 0) continue outer; probe.here("turn " + n); break outer; }`,
      ),
      log: after(at("turn 1"), ...released("x")),
    },
    initThrown: {
      body: `try { ${opening} ; ) throw new Error("out"); } catch { probe.here("caught"); }`,
      log: [...released("x"), at("caught")],
    },
    initFailing: {
      body: `try { for (await using x = opened("x"), y = boom(); ; ) probe.here("never"); } catch { probe.here("caught"); }`,
      log: [...released("x"), at("caught")],
    },
  };
  const { read, expected } = await played(heads);
  expect(read).toEqual(expected);
});

const handler = (body: string): string =>
  `import { onEnter } from "@gwenjs/core/scene";\n\nonEnter(async () => {\n  ${body}\n});\n`;
/** The leave resource this transform writes after each resource. */
const LEAVE = ": __leave }";

it("second run", async () => {
  const sources: Readonly<Record<string, readonly [source: string, wrote: string]>> = {
    block: [handler("{ await using a = open(); }"), LEAVE],
    two: [handler("{ await using a = open(), b = open(); }"), LEAVE],
    named: [handler("{ await using __endpoint = open(); }"), LEAVE],
    body: [handler("await using a = open();"), LEAVE],
    onlyWait: [handler("if (ready) { await using a = open(); }"), LEAVE],
    of: [handler("for (await using a of all()) use(a);"), LEAVE],
    ofNested: [handler("for (await using a of all()) { await using b = open(); }"), LEAVE],
    each: [handler("for await (await using a of all()) use(a);"), LEAVE],
    init: [handler("for (await using a = open(); more(a); ) use(a);"), LEAVE],
  };
  const read: [string, boolean, string | null][] = [];
  for (const [name, [source, wrote]] of Object.entries(sources)) {
    const first = await written(source);
    read.push([name, first?.includes(wrote) ?? false, await written(first ?? source)]);
  }
  expect(read).toEqual(Object.keys(sources).map((name) => [name, true, null]));
});

/** No `await using` in a handler the build rewrites. */
const NEITHER = `import { onEnter } from "@gwenjs/core/scene";
onEnter(async () => { using r = open(); });
game.onEnter(async () => { await using r = open(); });
export async function plain() { await using r = open(); }
`;
const TODAY = `import { onEnter } from "@gwenjs/core/scene";
onEnter(async () => { using r = open(); await load(); });
`;
/** What the base writes of `TODAY`, byte for byte. */
const TODAY_WRITTEN = `import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";
onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try { using r = open(); __resume(await __wait(()=>load()));  } finally { __leave(); }});
`;

it("only new forms", async () => {
  const using = await written(TODAY.replace("using r", "await using r"));
  expect({
    neither: await written(NEITHER),
    today: await written(TODAY),
    using: using?.includes(LEAVE) ?? false,
  }).toEqual({ neither: null, today: TODAY_WRITTEN, using: true });
});

/** One block, in a handler that waits nowhere else and in one that awaited before it. */
const USED: Readonly<Record<string, Case>> = {
  used: {
    body: `{ await using a = opened("a"); probe.here("body"); }\nprobe.here("after");`,
    log: after(at("body"), ...released("a")),
  },
};

/** What `USED` reads in a handler that holds the engine and no scene. */
async function outsideScene(place: Place) {
  const { read, expected } = await played(USED, place);
  const held = (parts: Record<string, string[]>): Record<string, string[]> =>
    Object.fromEntries(
      Object.entries(parts).map(([name, log]) => [
        name,
        log.map((line) => line.replace("A Cave scope", "A CORE:OUTSIDE_SCENE_CONTEXT no-scope")),
      ]),
    );
  return { read, expected: held(expected) };
}

it("exit handler", async () => {
  const { read, expected } = await outsideScene("onExit");
  expect(read).toEqual(expected);
});

it("preload handler", async () => {
  const { read, expected } = await outsideScene("onPreload");
  expect(read).toEqual(expected);
});

it("wrapper handler", async () => {
  const { read, expected } = await outsideScene("withAsyncContext");
  expect(read).toEqual(expected);
});

it("typed handler", async () => {
  const { read, expected } = await played(USED, "self.onEnter");
  expect(read).toEqual(expected);
});

it("typed second run", async () => {
  const source = `import { defineScene } from "@gwenjs/core/scene";\n\ndefineScene("s", (self) => { self.onEnter(async () => { { await using a = open(); } await load(); }); });\n`;
  const first = await written(source);
  expect([first?.includes(LEAVE) ?? false, await written(first ?? source)]).toEqual([true, null]);
});
