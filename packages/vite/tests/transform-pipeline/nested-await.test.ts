/**
 * @file An `await` whose argument holds an `await` builds. Its handler, typed or imported, holds
 * the engine and the scene in its calls and after them, not while it waits. Real engines.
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
import { useEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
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

/** Waits, then gives its argument back. */
const val = async (n: string): Promise<string> => { await probe.next(); return n; };
/** The calls below read their context when they are called. */
const two = (a: string, b: string): Promise<string> => { probe.here("call " + a + b); return val(a + b); };
const bad = async (): Promise<string> => { await probe.next(); throw new Error("bad"); };
const thrower = (n: string): Promise<string> => { probe.here("call " + n); throw new Error("sync"); };
const items = (n: string): Promise<string[]> => { probe.here("call " + n); return val(n).then((v) => [v + "1", v + "2"]); };
const open = (n: string) => {
  probe.here("call " + n);
  return val(n).then(() => ({ [Symbol.asyncDispose]() { probe.here("release " + n); return probe.next(); } }));
};
const base = async (tag: string) => { await probe.next(); return class { static tag = tag; }; };
const thrown = (error: unknown): string => (error instanceof Error ? error.message : "other");
`;

type Form = "typed" | "imported";

/** A scene whose handler, registered in the typed or in the imported form, runs `body`. */
function moduleOf(form: Form, body: string): string {
  const [self, callee] = form === "typed" ? ["self", "self.onEnter"] : ["", "onEnter"];
  const handler = `${callee}(async () => { useStore(Run).owner = "Cave";\n${body}\n});`;
  return `${HEAD}const Cave = defineScene("Cave", (${self}) => { ${handler} });\nexport const scenes = [Cave];\n`;
}

interface Game {
  readonly probe: { next: () => Promise<void>; here: (tag: string) => void };
  readonly look: () => readonly [unknown, unknown, string];
  readonly scenes: readonly SceneFactory[];
}

function isGame(loaded: unknown): loaded is Game {
  if (typeof loaded !== "object" || loaded === null) return false;
  if (!("probe" in loaded) || !("look" in loaded) || !("scenes" in loaded)) return false;
  return typeof loaded.look === "function" && Array.isArray(loaded.scenes);
}

type Engine = Awaited<ReturnType<typeof createEngine>>;

const NONE = "CORE:OUTSIDE_ENGINE_CONTEXT CORE:OUTSIDE_SCENE_CONTEXT no-scope";
const WAIT = `wait: ${NONE}`;
const END = `ok: ${NONE}`;
/** A tag read while the handler runs. */
const at = (tag: string): string => `${tag}: A Cave scope`;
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
  const result = await runPipeline(source, { id: "/src/nested.ts", units: BUILT_IN_UNITS });
  return result?.code ?? null;
}

/** What one module reads while it runs. A build or a load that fails is all it reads. */
async function run(source: string): Promise<string[]> {
  let game: unknown;
  try {
    const dir = mkdtempSync(join(testsRoot, "async-context-runtime-"));
    dirs.push(dir);
    const file = join(dir, "game.ts");
    writeFileSync(file, (await written(source)) ?? source);
    game = await import(pathToFileURL(file).href);
  } catch (error) {
    return [`build: ${String(error)}`];
  }
  if (!isGame(game)) throw new Error("runtime module is not the game");

  _engineSlot.unset();
  _setCurrentScope(null);
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  const log: string[] = [];
  const gates: (() => void)[] = [];
  const label = (): string => {
    const [current, store, scope] = game.look();
    return `${current === engine ? "A" : String(current)} ${String(store)} ${scope}`;
  };
  game.probe.here = (tag) => void log.push(`${tag}: ${label()}`);
  game.probe.next = () => new Promise<void>((resolve) => gates.push(resolve));

  const done = startScenes(
    engine,
    (registry) => {
      for (const scene of game.scenes) registry.register(scene);
    },
    "Cave",
  ).then(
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
  return log;
}

/** What `body` reads in the two forms, and `log`, what each should read. */
async function played(body: string, log: readonly string[]) {
  const typed = await run(moduleOf("typed", body));
  const imported = await run(moduleOf("imported", body));
  return { read: { typed, imported }, expected: { typed: log, imported: log } };
}

it("two in one call", async () => {
  const { read, expected } = await played(
    `probe.here("got " + await two(await val("a"), await val("b")));`,
    [WAIT, WAIT, at("call ab"), WAIT, at("got ab"), END],
  );
  expect(read).toEqual(expected);
});

it("three levels", async () => {
  const { read, expected } = await played(
    `probe.here("got " + await two(await two(await val("c"), "d"), "e"));`,
    [WAIT, at("call cd"), WAIT, at("call cde"), WAIT, at("got cde"), END],
  );
  expect(read).toEqual(expected);
});

it("await await", async () => {
  const { read, expected } = await played(`probe.here("got " + (await await val("f")));`, [
    WAIT,
    at("got f"),
    END,
  ]);
  expect(read).toEqual(expected);
});

it("object literal", async () => {
  const { read, expected } = await played(
    `probe.here("got " + JSON.stringify(await { k: await val("h") }));`,
    [WAIT, at(`got {"k":"h"}`), END],
  );
  expect(read).toEqual(expected);
});

it("inner rejects", async () => {
  const { read, expected } = await played(
    `try { await two(await bad(), "y"); } catch (e) { probe.here("caught " + thrown(e)); }`,
    [WAIT, at("caught bad"), END],
  );
  expect(read).toEqual(expected);
});

it("outer call throws", async () => {
  const { read, expected } = await played(
    `try { await thrower(await val("g")); } catch (e) { probe.here("caught " + thrown(e)); }`,
    [WAIT, at("call g"), at("caught sync"), END],
  );
  expect(read).toEqual(expected);
});

it("for await iterable", async () => {
  const { read, expected } = await played(
    `for await (const x of await items(await val("i"))) probe.here("item " + x);\nprobe.here("after");`,
    [WAIT, at("call i"), WAIT, at("item i1"), at("item i2"), at("after"), END],
  );
  expect(read).toEqual(expected);
});

it("await using initializer", async () => {
  const { read, expected } = await played(
    `{ await using a = await open(await val("o")); probe.here("body"); }\nprobe.here("after");`,
    [WAIT, at("call o"), WAIT, at("body"), `release o: ${NONE}`, WAIT, at("after"), END],
  );
  expect(read).toEqual(expected);
});

it("class head", async () => {
  // `extends` and a computed key are code of the handler, not of the class.
  const { read, expected } = await played(
    `probe.here("got " + await two((class extends (await base("e")) {}).tag, "x"));
await two(Object.keys(new (class { [await val("k")] = 1 })()).join(), "y");`,
    [WAIT, at("call ex"), WAIT, at("got ex"), WAIT, at("call ky"), WAIT, END],
  );
  const body = `class A extends (await base("s")) {}\nprobe.here("got " + A.tag);`;
  const alone = await run(moduleOf("typed", body));
  // With no nested `await`, the imported form keeps the code of the base.
  const kept = await written(moduleOf("imported", body));
  expect({ ...read, alone, kept }).toEqual({
    ...expected,
    alone: [WAIT, at("got s"), END],
    kept: null,
  });
});

/** What the build writes before the argument of an `await` that holds another. */
const HANDED = "((it) => () => it)(";

it("nested second run", async () => {
  const bodies = [
    `await two(await val("a"), "b");`,
    `await { k: await val("h") };`,
    `await await val("f");`,
    `for await (const x of await items(await val("i"))) use(x);`,
    `await using a = await open(await val("o"));`,
  ];
  const sources = bodies.flatMap((body) => [moduleOf("typed", body), moduleOf("imported", body)]);
  const read: unknown[] = [];
  for (const source of sources) {
    try {
      const first = await written(source);
      read.push([first?.includes(HANDED) ?? false, await written(first ?? source)]);
    } catch (error) {
      read.push(String(error));
    }
  }
  expect(read).toEqual(sources.map(() => [true, null]));
});

const single = (awaited: string): string =>
  `import { onEnter } from "@gwenjs/core/scene";\nonEnter(async () => { await ${awaited}; });\n`;
/** The module of `single` as written, around what became of its `await`. */
const wrapped = (part: string): string =>
  `import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";
import { onEnter } from "@gwenjs/core/scene";
onEnter(async () => { const [__wait, __resume, __leave] = __asyncContext(); try { ${part};  } finally { __leave(); }});
`;

it("inner function", async () => {
  const attempt = async (awaited: string): Promise<string | null> => {
    try {
      return await written(single(awaited));
    } catch (error) {
      return String(error);
    }
  };
  expect({
    inner: await attempt("f(async () => { await g(); })"),
    nested: await attempt("f(await g())"),
  }).toEqual({
    // An `await` of a nested function does not count: the code of the base.
    inner: wrapped("__resume(await __wait(()=>f(async () => { await g(); })))"),
    nested: wrapped(`__resume(await __wait(${HANDED}f(__resume(await __wait(()=>g()))))))`),
  });
});
