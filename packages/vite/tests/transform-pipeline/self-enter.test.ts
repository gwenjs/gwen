/**
 * @file The `onEnter` a `defineScene` factory reads from its argument is rewritten like the
 * imported one, and nothing else of that name is. The real pipeline; on real engines for what runs.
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

/** What every runtime module starts with: a scene store, a probe and what is current. */
const HEAD = `
import { useEngine } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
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
`;

/** A scene named after the form of its handler, which reads its context after its `await`. */
const handler = (callee: string, form: string): string =>
  `${callee}(async () => { own("${form}"); await probe.next(); probe.here("${form}"); });`;
const inPlace = (form: string, params: string, body: string): string =>
  `const ${form}Scene = defineScene("${form}", (${params}) => { ${body} });`;

const FORMS = [
  "self",
  "other",
  "param",
  "renamed",
  "body",
  "bodyRenamed",
  "expression",
  "declared",
  "arrowConst",
  "functionConst",
];

const TYPED = `${HEAD}
${inPlace("self", "self", handler("self.onEnter", "self"))}
${inPlace("other", "scene", handler("scene.onEnter", "other"))}
${inPlace("param", "{ onEnter }", handler("onEnter", "param"))}
${inPlace("renamed", "{ onEnter: enter }", handler("enter", "renamed"))}
${inPlace("body", "self", `const { onEnter } = self; ${handler("onEnter", "body")}`)}
${inPlace("bodyRenamed", "self", `const { onEnter: enter } = self; ${handler("enter", "bodyRenamed")}`)}
const expressionScene = defineScene("expression", function (self) { ${handler("self.onEnter", "expression")} });
function declared(self) { ${handler("self.onEnter", "declared")} }
const declaredScene = defineScene("declared", declared);
// A property of the name of the factory is not a reference to it.
export const menu = { declared: 1 };
export const read1 = (): number => menu.declared;
const arrowConst = (self) => { ${handler("self.onEnter", "arrowConst")} };
const arrowConstScene = defineScene("arrowConst", arrowConst);
const functionConst = function (self) { ${handler("self.onEnter", "functionConst")} };
const functionConstScene = defineScene("functionConst", functionConst);

export const scenes = [${FORMS.map((form) => `${form}Scene`).join(", ")}];
`;

const WAITING = `${HEAD}
const caveScene = defineScene("Cave", (self) => {
  self.onEnter(async () => {
    own("Cave");
    await probe.next();
    probe.here("one");
    await probe.next();
    probe.here("two");
  });
});
const towerScene = defineScene("Tower", ({ onEnter: enter }) => {
  enter(async () => {
    own("Tower");
    await probe.next();
    probe.here("one");
    await probe.next();
    probe.here("two");
  });
});
const badScene = defineScene("Bad", (self) => {
  self.onEnter(async () => {
    own("Cave");
    await probe.next();
    probe.here("one");
    throw new Error("after");
  });
});

export const scenes = [caveScene, towerScene, badScene];
`;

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

/** The code the build writes, or `source` when it leaves it as it is. */
async function built(source: string): Promise<string> {
  const result = await runPipeline(source, { id: "/src/self.ts", units: BUILT_IN_UNITS });
  return result?.code ?? source;
}

/** The game of `source` as the build writes it, its log, and the gates its handlers wait on. */
async function session(source: string) {
  const dir = mkdtempSync(join(testsRoot, "async-context-runtime-"));
  dirs.push(dir);
  const file = join(dir, "game.ts");
  writeFileSync(file, await built(source));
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

  /** A timer reads at each wait, then that wait ends. */
  async function drive(running: Promise<unknown>): Promise<string[]> {
    const done = running.then(
      () => "ok",
      () => "thrown",
    );
    for (;;) {
      await tick();
      const gate = gates.shift();
      if (gate === undefined) break;
      log.push(await new Promise((resolve) => setTimeout(() => resolve(`timer: ${label()}`), 0)));
      gate();
    }
    const outcome = await done;
    log.push(`${outcome}: ${label()}`);
    return log.splice(0);
  }

  return { engine, enter, drive };
}

it("every typed form", async () => {
  const run = await session(TYPED);
  const read: string[] = [];
  for (const form of FORMS) {
    const played = await run.drive(run.enter(await run.engine("A"), form));
    read.push(...played.filter((line) => line.startsWith(`${form}:`)));
  }
  expect(read).toEqual(FORMS.map((form) => `${form}: A ${form} scope`));
});

/** The names a rewritten handler of `code` awaits. */
const rewritten = (code: string): string[] =>
  code
    .split("__wait(()=>")
    .slice(1)
    .map((part) => part.slice(0, part.indexOf("))")));

const IMPORT = `import { defineScene } from "@gwenjs/core/scene";\n`;
/** A handler the build must rewrite, beside what it must not. */
const SURE = `export const Kept = defineScene("kept", (kept) => { kept.onEnter(async () => { await sure; }); });\n`;
const call = (callee: string, awaited: string): string =>
  `${callee}(async () => { await ${awaited}; });`;

it("foreign onEnter", async () => {
  const foreign = [
    call("game.onEnter", "outside"),
    call("game.onEnter", "inside"),
    call("onEnter", "taken"),
    call("game.self.onEnter", "nested"),
    call("self.menu.onEnter", "deeper"),
    call("onEnter", "plain"),
  ];
  const [outside, inside, taken, nested, deeper, plain] = foreign;
  const source = `${IMPORT}${outside}
export const Main = defineScene("main", (self) => {
  ${inside}
  const { onEnter } = game;
  ${taken}
  ${nested}
  ${deeper}
  ${call("self.onEnter", "sure")}
});
export const build = ({ onEnter }) => { ${plain} };
// A write to another object says nothing of the argument.
export const Other = defineScene("other", ({ onEnter }) => {
  game.onEnter = stub;
  ${call("onEnter", "other")}
});
`;
  const code = await built(source);
  expect({
    rewritten: rewritten(code),
    kept: foreign.filter((text) => text !== undefined && code.includes(text)),
  }).toEqual({ rewritten: ["sure", "other"], kept: foreign });
});

/** A scene whose factory takes `params`; `body` holds what the build is not sure of. */
const scene = (params: string, body: string): string =>
  `export const Main = defineScene("main", (${params}) => { ${body} });`;
const unsure = call("self.onEnter", "unsure");
const bare = call("onEnter", "unsure");
const named = `function build(self) { ${unsure} }\n`;
const held = `const build = (self) => { ${unsure} };\n`;
const passed = `export const Main = defineScene("main", build);`;

/** One module for each form the build is not sure of. */
const UNSURE: Readonly<Record<string, string>> = {
  shadowParameter: scene("self", `[game].forEach((self) => { ${unsure} });`),
  shadowConst: scene("self", `{ const self = game; ${unsure} }`),
  shadowFunction: scene("self", `{ function self() {} ${unsure} }`),
  shadowClass: scene("self", `{ class self {} ${unsure} }`),
  shadowCatch: scene("self", `try { risky(); } catch (self) { ${unsure} }`),
  nestedVar: scene("self", `if (game) { var self = game; } ${unsure}`),
  enum: scene("self", `{ enum self { one } } ${unsure}`),
  namespace: `namespace self { export const one = 1; }\n${scene("self", unsure)}`,
  assigned: scene("self", `self = game; ${unsure}`),
  memberWritten: scene("self", `self.onEnter = stub; ${unsure}`),
  castWritten: scene("self", `(self as Writable).onEnter = stub; ${unsure}`),
  logicalWritten: scene("self", `self["onEnter"] ||= stub; ${unsure}`),
  arrayWritten: scene("self", `[self.onEnter] = stubs; ${unsure}`),
  objectWritten: scene("self", `({ stub: self.onEnter, ...rest } = game); ${unsure}`),
  forMember: scene("self", `for (self.onEnter of stubs) {} ${unsure}`),
  takenFromWritten: scene("self", `self.onEnter = stub; const { onEnter } = self; ${bare}`),
  letTaken: scene("self", `let { onEnter } = self; ${bare}`),
  destructuredAssigned: scene("{ onEnter }", `onEnter = stub; ${bare}`),
  destructuredArray: scene("{ onEnter }", `[onEnter = stub] = stubs; ${bare}`),
  destructuredObject: scene("{ onEnter }", `({ a: onEnter } = game); ${bare}`),
  destructuredShorthand: scene("{ onEnter }", `({ onEnter } = game); ${bare}`),
  forHead: scene("{ onEnter }", `for (onEnter of stubs) {} ${bare}`),
  forInHead: scene("{ onEnter }", `for (onEnter in game) {} ${bare}`),
  optionalMember: scene("self", call("self?.onEnter", "unsure")),
  optionalCall: scene("self", call("self.onEnter?.", "unsure")),
  computed: scene("self", call(`self["onEnter"]`, "unsure")),
  otherMethod: scene("self", call("self.onExit", "unsure")),
  alias: scene("self", `const alias = self; ${call("alias.onEnter", "unsure")}`),
  defaulted: scene("self = game", unsure),
  defaultedPattern: scene("{ onEnter } = game", bare),
  rest: scene("...self", unsure),
  second: scene("first, self", unsure),
  shadowedDefineScene: `{ const defineScene = (_name, factory) => factory; defineScene("main", (self) => { ${unsure} }); }`,
  exportedFunction: `export ${named}${passed}`,
  exportedConst: `export ${held}${passed}`,
  exportedDefault: `export default ${named}${passed}`,
  exportedList: `${held}export { build };\n${passed}`,
  calledToo: `${named}build(game);\n${passed}`,
  storedToo: `${held}export const all = { build };\n${passed}`,
  reassigned: `${named}build = stub;\n${passed}`,
  letHeld: `let build = (self) => { ${unsure} };\n${passed}`,
  neverGiven: `${named}${scene("", "")}`,
};

it("unsure forms", async () => {
  const read: [string, string[]][] = [];
  for (const [form, module] of Object.entries(UNSURE)) {
    read.push([form, rewritten(await built(`${IMPORT}${module}\n${SURE}`))]);
  }
  expect(read).toEqual(Object.keys(UNSURE).map((form) => [form, ["sure"]]));
});

it("context while running", async () => {
  const run = await session(WAITING);
  const ended = await run.drive(run.enter(await run.engine("A"), "Cave"));
  const thrown = await run.drive(run.enter(await run.engine("A"), "Bad"));
  const first = await run.engine("A");
  const second = await run.engine("B");
  // B starts once A waits inside `onEnter`: the two handlers then interleave.
  const one = run.enter(first, "Cave");
  await tick();
  const both = await run.drive(Promise.all([one, run.enter(second, "Tower")]));
  const wait = `timer: ${NONE}`;
  expect({ ended, thrown, both }).toEqual({
    ended: [wait, "one: A Cave scope", wait, "two: A Cave scope", `ok: ${NONE}`],
    thrown: [wait, "one: A Cave scope", `thrown: ${NONE}`],
    both: [
      wait,
      "one: A Cave scope",
      wait,
      "one: B Tower scope",
      wait,
      "two: A Cave scope",
      wait,
      "two: B Tower scope",
      `ok: ${NONE}`,
    ],
  });
});
