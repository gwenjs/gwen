/**
 * @file The optional slots of `modules()`, through `GwenApp`: what `load` gives, what `false`
 * turns off, and when `load` runs.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  defineGwenModule,
  optionalModule,
  type GwenBroughtModules,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import { GwenError, type GwenSlotOverrides } from "@gwenjs/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";

type Entry = GwenModuleCall | GwenModuleBare;

/** The package of each slot here: `packages/app` lists it and has it installed. */
const FROM = { package: "@gwenjs/kit" };

interface LeafOptions {
  a?: number;
  b?: number;
}

/** The modules whose `setup` ran, in order, and the options each one got. */
let ran: string[] = [];
let got = new Map<string, object>();
/** The calls of `load`, by the module it gives. */
let loads: string[] = [];
const roots: string[] = [];

beforeEach(() => {
  ran = [];
  got = new Map();
  loads = [];
});
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function record(name: string, options: object): void {
  ran.push(name);
  got.set(name, { ...options });
}

/** A module that brings none. */
function leaf(name: string) {
  return defineGwenModule<LeafOptions>({
    meta: { name },
    setup: (options) => record(name, options),
  });
}

/** A module that brings the slots `brings` gives. */
function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({
    meta: { name },
    modules: brings,
    setup: (options) => record(name, options),
  });
}

/** An optional slot that gives `entry` and counts its calls under `name`. */
function lazy<Given extends Entry>(name: string, entry: Given) {
  return optionalModule(async () => {
    loads.push(name);
    return entry;
  }, FROM);
}

async function setup(modules: readonly Entry[], root?: string): Promise<GwenApp> {
  const app = new GwenApp();
  const local = root === undefined ? { localModulesDir: false as const } : {};
  const config = resolveLoadedConfig({ ...local, modules: [...modules] });
  await app.setupModules(config, root === undefined ? {} : { root });
  return app;
}

/** The refusal of a game: its code and its issues. A game that is accepted has neither. */
async function refusal(modules: readonly Entry[], root?: string) {
  try {
    await setup(modules, root);
    return { code: undefined, issues: [] };
  } catch (error) {
    if (!(error instanceof GwenAppConfigError)) throw error;
    return { code: error.code, issues: error.issues };
  }
}

/** A refused game: each issue as `path | received`. Else the options each `setup` got. */
async function outcome(modules: readonly Entry[]) {
  ran = [];
  got = new Map();
  loads = [];
  const { issues } = await refusal(modules);
  if (issues.length === 0) return Object.fromEntries(got);
  return [...issues.map((issue) => `${issue.path} | ${issue.received}`), ...ran];
}

/** The outcome of a game and the calls of `load` it made. */
async function counted(modules: readonly Entry[]) {
  return { got: await outcome(modules), loads };
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

describe("an optional slot", () => {
  it("an optional slot loads its module", async () => {
    const low = defineGwenModule<LeafOptions>({
      meta: { name: "low" },
      defaults: { b: 2 },
      setup: (options) => record("low", options),
    });
    const called = kit("called", () => ({ low: lazy("low", low({ a: 1 })) }));
    const bare = kit("bare", () => ({ low: lazy("low", low) }));

    expect((await refusal([called()])).issues).toEqual([]);
    expect({ ran, loads }).toEqual({ ran: ["low", "called"], loads: ["low"] });
    const at = "modules.0.modules.low";
    expect((await setup([called])).modules).toEqual([
      {
        name: "low",
        options: { b: 2, a: 1 },
        broughtBy: "called",
        brings: [],
        sources: [
          { path: ["b"], from: "default" },
          { path: ["a"], from: "module", module: "called", at: `${at}.a` },
        ],
      },
      { name: "called", options: {}, brings: [{ slot: "low", module: "low", at }], sources: [] },
    ]);

    const deep = leaf("deep");
    const mid = kit("mid", () => ({ deep: lazy("deep", deep) }));
    const outer = kit("outer", () => ({ mid: lazy("mid", mid) }));
    expect({
      bare: await outcome([bare()]),
      game: await outcome([changed(called, { low: { a: 9 } })]),
      listedToo: await outcome([low({ b: 3 }), called()]),
      nested: await outcome([changed(outer, { mid: { modules: { deep: { a: 4 } } } })]),
    }).toEqual({
      bare: { low: { b: 2 }, bare: {} },
      game: { low: { b: 2, a: 9 }, called: {} },
      listedToo: { low: { a: 1, b: 3 }, called: {} },
      nested: { deep: { a: 4 }, mid: {}, outer: {} },
    });

    // A loaded kit asks the owner of the slot for another option: the slot is loaded again.
    const seen: (number | undefined)[] = [];
    const child = leaf("child");
    const host = defineGwenModule({
      meta: { name: "host" },
      defaults: { n: 0 },
      modules: (options) => ({
        child: optionalModule(async () => {
          seen.push(options.n);
          return child({ a: options.n });
        }, FROM),
      }),
      setup: (options) => record("host", options),
    });
    const asker = kit("asker", () => ({ host: host({ n: 5 }) }));
    const far = kit("far", () => ({ asker: lazy("asker", asker) }));
    const result = await outcome([host(), far()]);
    expect({ result, seen }).toEqual({
      result: { child: { a: 5 }, host: { n: 5 }, asker: {}, far: {} },
      seen: [0, 5],
    });

    // The module loaded again runs, even when nothing but its code differs from the first one.
    let installed: number | undefined;
    const quiet = defineGwenModule({
      meta: { name: "quiet" },
      defaults: { n: 0 },
      modules: ({ n }) => ({
        code: optionalModule(
          async () =>
            defineGwenModule({
              meta: { name: "code" },
              setup: () => {
                installed = n;
              },
            }),
          FROM,
        ),
      }),
      setup() {},
    });
    const again = kit("again", () => ({ quiet: quiet({ n: 5 }) }));
    await setup([quiet(), kit("behind", () => ({ again: lazy("again", again) }))()]);
    expect(installed).toBe(5);

    // The same for the slots below it: they are loaded again from the module that replaces it.
    const heavy = leaf("heavy");
    const tool = (a: number) => kit("tool", () => ({ heavy: lazy("heavy", heavy({ a })) }));
    /** `shelf` loads `mid(n)`, and a kit behind a `load` asks it for `n: 5`. */
    const under = async (mid: (n: number) => GwenModuleBare) => {
      const shelf = defineGwenModule({
        meta: { name: "shelf" },
        defaults: { n: 0 },
        modules: ({ n }) => ({ mid: optionalModule(async () => mid(n), FROM) }),
        setup() {},
      });
      const asks = kit("asks", () => ({ shelf: shelf({ n: 5 }) }));
      await outcome([shelf(), kit("late", () => ({ asks: lazy("asks", asks) }))()]);
      return got.get("heavy");
    };
    expect({
      loaded: await under(tool),
      written: await under((n) => kit("wrapper", () => ({ tool: tool(n) }))),
    }).toEqual({ loaded: { a: 5 }, written: { a: 5 } });
    // A `modules()` that writes a module at each read does not load its slot again.
    expect(await counted([kit("plain", () => ({ tool: tool(1) }))()])).toEqual({
      got: { heavy: { a: 1 }, tool: {}, plain: {} },
      loads: ["heavy"],
    });

    // A cycle through a slot whose options it changes is told as a cycle.
    const back: GwenModuleBare = kit("back", () => ({ ring: ring({ n: 5 }) }));
    const ring = defineGwenModule({
      meta: { name: "ring" },
      defaults: { n: 0 },
      modules: () => ({ back: lazy("back", back) }),
      setup() {},
    });
    expect((await refusal([ring()])).issues.map((issue) => issue.received)).toEqual([
      '"ring" brings "back" brings "ring"',
    ]);

    // Options that change at each read end the calls of `load`.
    let reads = 0;
    let calls = 0;
    const restless = defineGwenModule({
      meta: { name: "restless" },
      defaults: {
        get read() {
          return ++reads;
        },
      },
      modules: () => ({
        low: optionalModule(async () => {
          if (++calls > 100) throw new Error("`load` without end");
          return low();
        }, FROM),
      }),
      setup() {},
    });
    expect((await refusal([restless()])).issues.map((issue) => issue.received)).toEqual([
      "others after 64 calls of `load`",
    ]);
  });

  it("false drops one request only", async () => {
    const low = leaf("low");
    const a = kit("a", () => ({ low: lazy("low", low) }));
    const b = kit("b", () => ({ low: lazy("low", low) }));
    const off = { low: false } as const;

    const one = await counted([changed(a, off), b()]);
    expect(ran.filter((name) => name === "low")).toEqual(["low"]);
    expect({
      one,
      both: await counted([changed(a, off), changed(b, off)]),
      listed: await counted([low({ a: 1 }), changed(a, off)]),
    }).toEqual({
      one: { got: { low: {}, a: {}, b: {} }, loads: ["low"] },
      both: { got: { a: {}, b: {} }, loads: [] },
      listed: { got: { low: { a: 1 }, a: {} }, loads: [] },
    });

    // A slot that holds the `false` of `cond && optionalModule()` is not optional.
    const held = (on: boolean) => kit("held", () => ({ low: on && lazy("low", low) }));
    expect(await counted([changed(held(false), off)])).toEqual({
      got: ["modules.0.modules.low | false"],
      loads: [],
    });
    expect((await refusal([changed(held(false), off)])).issues[0]?.expected).toBe(
      "options or a module: the slot is not optional",
    );
  });

  it("no load for a slot off or replaced", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const owner = kit("owner", () => ({ low: lazy("low", low) }));
    /** A kit that writes `change`, three walks under the game. */
    const later = (change: object | false) => {
      const writer = kit("writer", () => ({ owner: changed(owner, { low: change }) }));
      const mid = kit("mid", () => ({ writer }));
      return kit("far", () => ({ mid }));
    };
    const kits = { owner: {}, writer: {}, mid: {}, far: {} };

    expect({
      offLater: await counted([owner(), later(false)()]),
      replacedLater: await counted([owner(), later(other)()]),
      replaced: await counted([changed(owner, { low: other })]),
    }).toEqual({
      offLater: { got: kits, loads: [] },
      replacedLater: { got: { other: {}, ...kits }, loads: [] },
      replaced: { got: { other: {}, owner: {} }, loads: [] },
    });

    // The writer is itself behind a `load`: the slot still ends off.
    const writes = kit("writes", () => ({ owner: changed(owner, { low: false }) }));
    const late = kit("late", () => ({ writes: lazy("writes", writes) }));
    expect(await outcome([owner(), late()])).toEqual({ owner: {}, writes: {}, late: {} });
  });

  it("a load that gives no module", async () => {
    const cause = new Error("no package");
    // A slot of a kit built before `package`, or of plain JS: no type checks it.
    const none: GwenBroughtModules = {};
    const load = async (): Promise<GwenModuleBare> => {
      throw cause;
    };
    const broken = kit("broken", () =>
      Object.assign(none, { low: { kind: "gwen:optional-slot", load } }),
    );
    const outer = kit("outer", () => ({ broken }));
    const thrown = await setup([outer()]).then(
      () => undefined,
      (error: unknown) => error,
    );
    const failure = thrown instanceof GwenError ? thrown : undefined;

    expect({ code: failure?.code, cause: failure?.cause, message: failure?.message }).toEqual({
      code: "APP:MODULE_LOAD_FAILED",
      cause,
      message: expect.stringContaining(
        '"modules.0.modules.broken.modules.low", brought by "broken"',
      ),
    });

    const root = mkdtempSync(path.join(tmpdir(), "gwen-module-graph-"));
    roots.push(root);
    mkdirSync(path.join(root, "src/modules"), { recursive: true });
    writeFileSync(
      path.join(root, "src/modules/plain.ts"),
      `export default {
        meta: {},
        modules: () => ({ low: { kind: "gwen:optional-slot", load: async () => 5 } }),
        setup() {},
      };`,
    );
    expect(await refusal([], root)).toEqual({
      code: "APP:CONFIG_INVALID",
      issues: [
        {
          path: "local:plain.modules.low",
          expected: "`load` that gives a module, called or bare",
          received: "5",
          owner: "local:plain",
        },
      ],
    });
  });

  it("false against other writes", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const third = leaf("third");
    const inner = kit("inner", () => ({ low: lazy("low", low) }));
    const writes = (name: string, change: object | false) =>
      kit(name, () => ({ inner: changed(inner, { low: change }) }));
    const off = writes("off", false);
    const off2 = writes("off2", false);
    const opts = writes("opts", { a: 5 });
    const mod = writes("mod", other);
    const at = "modules.1.modules.inner.modules.low";
    const agree =
      "one change: write `inner({ modules: { low: ... } })` in `modules`, `...` being a module";
    const issue = (received: string, owner: string) => ({
      path: at,
      expected: agree,
      received,
      owner,
      conflictsWith: "off",
    });

    expect({
      options: (await refusal([off(), opts()])).issues,
      module: (await refusal([off(), mod()])).issues,
      twice: await counted([off(), off2()]),
    }).toEqual({
      options: [issue('false from "off", {"a":5} from "opts"', "opts")],
      module: [issue('false from "off", module "other" from "mod"', "mod")],
      twice: { got: { inner: {}, off: {}, off2: {} }, loads: [] },
    });

    /** `change`, written above the kit that says `false` and `beside`. */
    const settled = (beside: GwenModuleBare, change: object | false) =>
      kit("top", () => ({ off, beside, inner: changed(inner, { low: change }) }));
    const under = { inner: {}, off: {}, top: {} };
    expect({
      off: await counted([settled(opts, false)()]),
      module: await counted([settled(opts, third)()]),
      options: await counted([settled(opts, { b: 2 })()]),
      moduleBeside: await counted([settled(mod, { b: 2 })()]),
    }).toEqual({
      off: { got: { ...under, opts: {} }, loads: [] },
      module: { got: { ...under, opts: {}, third: {} }, loads: [] },
      options: { got: { ...under, opts: {}, low: { a: 5, b: 2 } }, loads: ["low"] },
      moduleBeside: { got: { ...under, mod: {}, other: { b: 2 } }, loads: [] },
    });

    const overOff = kit("over", () => ({ off, inner: changed(inner, { low: { a: 1 } }) }));
    const overOptions = kit("over", () => ({ opts, inner: changed(inner, { low: false }) }));
    expect({
      kitOverOff: await counted([overOff()]),
      kitOverOptions: await counted([overOptions()]),
      gameOptions: await counted([off(), changed(inner, { low: { a: 1 } })]),
      gameOff: await counted([opts(), changed(inner, { low: false })]),
    }).toEqual({
      kitOverOff: { got: { low: { a: 1 }, inner: {}, off: {}, over: {} }, loads: ["low"] },
      kitOverOptions: { got: { inner: {}, opts: {}, over: {} }, loads: [] },
      gameOptions: { got: { low: { a: 1 }, inner: {}, off: {} }, loads: ["low"] },
      gameOff: { got: { inner: {}, opts: {} }, loads: [] },
    });

    const outer = kit("outer", () => ({ inner }));
    const deep = (change: object | false) =>
      changed(outer, { inner: { modules: { low: change } } });
    const slot = (change: object | false) => changed(inner, { low: change });
    const once = (received: string) => [
      {
        path: "modules.0.modules.inner.modules.low",
        expected: "one module: write the slot once",
        received: `${received} at modules.1.modules.low`,
        owner: "inner",
      },
    ];
    expect({
      options: (await refusal([deep(false), slot({ a: 1 })])).issues,
      module: (await refusal([deep(other), slot(false)])).issues,
      twice: await counted([deep(false), slot(false)]),
    }).toEqual({
      options: once('false here, {"a":1}'),
      module: once('module "other" here, false'),
      twice: { got: { inner: {}, outer: {} }, loads: [] },
    });
  });
});
