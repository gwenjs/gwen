/**
 * @file The modules that `modules()` of a module brings, through `GwenApp`: what a brought module
 * gets, when it sets up, the values of its options, and every refusal.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import tween from "@gwenjs/core/tween/module";
import {
  defineGwenModule,
  optionalModule,
  type GwenBroughtModules,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import type { GwenSlotOverrides } from "@gwenjs/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";

type Entry = GwenModuleCall | GwenModuleBare;

interface LeafOptions {
  a?: number;
  b?: number | undefined;
  rec?: { x?: number; y?: number; z?: number };
  list?: number[] | undefined;
  text?: string;
}

/** The modules whose `setup` ran, in order, and the options each one got. */
let ran: string[] = [];
let got = new Map<string, object>();
const roots: string[] = [];

beforeEach(() => {
  ran = [];
  got = new Map();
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

/** A project root with `files`, path to text. */
function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), "gwen-module-graph-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

interface Game {
  /** Keys of `gwen.config.ts` besides `modules`. */
  readonly config?: Record<string, unknown>;
  /** A project root: its `src/modules` are loaded. */
  readonly root?: string;
}

async function setup(modules: readonly Entry[], game: Game = {}): Promise<GwenApp> {
  const app = new GwenApp();
  const local = game.root === undefined ? { localModulesDir: false as const } : {};
  const config = resolveLoadedConfig({ ...game.config, ...local, modules: [...modules] });
  await app.setupModules(config, game.root === undefined ? {} : { root: game.root });
  return app;
}

/** The refusal of a game: its code and its issues. A game that is accepted has neither. */
async function refusal(modules: readonly Entry[], game?: Game) {
  try {
    await setup(modules, game);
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
  const { issues } = await refusal(modules);
  if (issues.length === 0) return Object.fromEntries(got);
  return [...issues.map((issue) => `${issue.path} | ${issue.received}`), ...ran];
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

/** `GwenApp.modules` of a game. The message of its refusal otherwise. */
async function listed(modules: readonly Entry[]) {
  try {
    return (await setup(modules)).modules;
  } catch (error) {
    if (!(error instanceof GwenAppConfigError)) throw error;
    return error.message;
  }
}

const tweenOptions = (app: GwenApp): unknown =>
  app.pluginDeclarations.find((declaration) => declaration.export === "TweenPlugin")?.options;

describe("a module brought by a module", () => {
  it("brought takes the listed path", async () => {
    const child = defineGwenModule<{ size?: number; tag?: string }>({
      meta: { name: "@t/child", coreBuild: { id: "physics2d" } },
      implements: { visual: "@t/child/visual" },
      defaults: { size: 3, tag: "own" },
      features: [{ name: "spark", flag: "__GWEN_SPARK__", uses: [] }],
      setup(options, gwen) {
        record("@t/child", options);
        gwen.addAutoImports([{ name: "useChild", from: "@t/child" }]);
      },
    });
    const app = await setup([kit("@t/kit", () => ({ child: child({ tag: "kit" }) }))()]);

    expect({
      options: got.get("@t/child"),
      build: app.coreBuild.build,
      spark: app.features.list().find((feature) => feature.name === "spark")?.module,
      imports: app.autoImports.filter((each) => each.from === "@t/child"),
      visual: app.contractLinks.get("visual"),
    }).toEqual({
      options: { size: 3, tag: "kit" },
      build: "physics2d",
      spark: "@t/child",
      imports: [{ name: "useChild", from: "@t/child" }],
      visual: "@t/child/visual",
    });
  });

  it("brought validate path", async () => {
    const child = defineGwenModule<{ n?: number }>({
      meta: { name: "child" },
      validate: (options) =>
        (options.n ?? 0) < 0
          ? [{ path: "n", expected: "0 or more", received: String(options.n), owner: "" }]
          : [],
      setup() {},
    });
    const mid = kit("mid", () => ({ deep: child({ n: -1 }) }));
    const top = kit("top", () => ({ mid: mid() }));
    const root = project({
      "src/modules/bringer.ts": `
        const child = Object.assign(() => ({ kind: "gwen:module-call", module: child }), {
          meta: { name: "child" },
          validate: () => [{ path: "n", expected: "0 or more", received: "-1", owner: "" }],
          setup() {},
        });
        export default { meta: {}, modules: () => ({ child }), setup() {} };
      `.trim(),
    });
    const pathsOf = async (modules: readonly Entry[], game?: Game): Promise<string[]> =>
      (await refusal(modules, game)).issues.map((issue) => `${issue.owner} ${issue.path}`);

    expect({
      brought: await pathsOf([top()]),
      listed: await pathsOf([kit("kit", () => ({ c: child({ n: -1 }) }))(), child()]),
      local: await pathsOf([], { root }),
    }).toEqual({
      brought: ["child modules.0.modules.mid.modules.deep.n"],
      listed: ["child modules.1.n"],
      local: ["child local:bringer.modules.child.n"],
    });
  });

  it("brought sets up first", async () => {
    const run = async (modules: readonly Entry[]): Promise<string[]> => {
      ran = [];
      await setup(modules);
      return ran;
    };
    const low = leaf("low");
    const mid = kit("mid", () => ({ low: low(), off: false, none: undefined }));
    const two = kit("two-levels", () => ({ mid }));
    const shared = leaf("shared");
    const a = kit("a", () => ({ shared }));
    const b = kit("b", () => ({ shared: shared() }));
    const diamond = kit("diamond", () => ({ a, b }));
    const other = leaf("other");

    expect({
      two: await run([two]),
      diamond: await run([diamond]),
      twice: await run([kit("twice", () => ({ one: low, two: low() }))]),
      listedBefore: await run([low, mid]),
      listedAfter: await run([other, mid, low]),
    }).toEqual({
      two: ["low", "mid", "two-levels"],
      diamond: ["shared", "a", "b", "diamond"],
      twice: ["low", "twice"],
      listedBefore: ["low", "mid"],
      listedAfter: ["other", "low", "mid"],
    });
  });

  it("merge order", async () => {
    const low = defineGwenModule<LeafOptions>({
      meta: { name: "low" },
      defaults: { a: 1, b: 1, rec: { x: 1, y: 1, z: 1 }, list: [1, 2] },
      setup: (options) => record("low", options),
    });
    const mid = defineGwenModule({
      meta: { name: "mid" },
      defaults: { n: 0 },
      modules: (options) => ({
        low: low({ a: options.n, b: undefined, rec: { y: 2, z: 2 }, list: [3] }),
      }),
      setup() {},
    });

    await setup([kit("top", () => ({ mid }))(), low({ rec: { z: 3 } }), mid({ n: 5 })]);

    expect(got.get("low")).toEqual({ a: 5, b: 1, rec: { x: 1, y: 2, z: 3 }, list: [3] });
  });

  it("merge order past what a print shows", async () => {
    const list = (last: number): number[] => [...Array<number>(150).fill(0), last];
    let seen: number | undefined;
    const low = defineGwenModule<LeafOptions>({
      meta: { name: "low" },
      setup: (options) => {
        seen = options.list?.at(-1) ?? options.a;
      },
    });
    const long = defineGwenModule({
      meta: { name: "long" },
      defaults: { list: list(1) },
      modules: (options) => ({ low: low({ list: options.list }) }),
      setup() {},
    });
    const getter = defineGwenModule({
      meta: { name: "getter" },
      defaults: { a: 1 },
      modules: (options) => ({
        low: low({
          get a() {
            return options.a;
          },
        }),
      }),
      setup() {},
    });
    const run = async (modules: readonly Entry[]): Promise<number | undefined> => {
      await setup(modules);
      return seen;
    };

    expect({
      list: await run([long(), kit("top", () => ({ long: long({ list: list(2) }) }))()]),
      getter: await run([getter(), kit("top", () => ({ getter: getter({ a: 2 }) }))()]),
    }).toEqual({ list: 2, getter: 2 });
  });

  it("kits disagree", async () => {
    const low = leaf("low");
    const a = kit("kit-a", () => ({ low: low({ rec: { x: 900 } }) }));
    const b = kit("kit-b", () => ({ low: low({ rec: { x: 300 } }) }));
    const same = kit("kit-c", () => ({ low: low({ rec: { x: 900, y: 2 } }) }));
    const issue = (where: string, received: string, owner: string) => ({
      path: `${where}.rec.x`,
      expected: "one value: write `low({ rec: { x: ... } })` in `modules`",
      received,
      owner,
      conflictsWith: "kit-a",
    });

    expect({
      beside: await refusal([a(), b()]),
      otherOption: (await refusal([a(), b(), low({ a: 1 })])).issues,
      ran,
    }).toEqual({
      beside: {
        code: "APP:CONFIG_CONFLICT",
        issues: [issue("modules.1.modules.low", '900 from "kit-a", 300 from "kit-b"', "kit-b")],
      },
      otherOption: [issue("modules.1.modules.low", '900 from "kit-a", 300 from "kit-b"', "kit-b")],
      ran: [],
    });

    await setup([a(), b(), low({ rec: { x: 1 } })]);
    expect(got.get("low")).toEqual({ rec: { x: 1 } });
    await setup([a(), same()]);
    expect(got.get("low")).toEqual({ rec: { x: 900, y: 2 } });
  });

  it("cycle path", async () => {
    const one: GwenModuleBare = kit("one", () => ({ two }));
    const two: GwenModuleBare = kit("two", () => ({ one }));
    const self: GwenModuleBare = kit("self", () => ({ again: self }));
    const cycle = (where: string, chain: string, owner: string) => ({
      path: where,
      expected: "modules that do not bring each other",
      received: chain,
      owner,
    });

    expect({
      two: await refusal([one]),
      self: (await refusal([self])).issues,
      ran,
    }).toEqual({
      two: {
        code: "APP:CONFIG_INVALID",
        issues: [
          cycle("modules.0.modules.two.modules.one", '"one" brings "two" brings "one"', "one"),
        ],
      },
      self: [cycle("modules.0.modules.again", '"self" brings "self"', "self")],
      ran: [],
    });
  });

  it("failing modules", async () => {
    const boom = defineGwenModule<{ n?: number }>({
      meta: { name: "boom" },
      validate: () => [{ path: "n", expected: "a gravity", received: "none", owner: "" }],
      modules: (): GwenBroughtModules => {
        throw new Error("no gravity");
      },
      setup() {},
    });
    const late = defineGwenModule({
      meta: { name: "late" },
      modules: async (): Promise<GwenBroughtModules> => {
        throw new Error("no network");
      },
      setup() {},
    });
    const plain = (modules: string): string =>
      project({
        "src/modules/plain.ts": `export default { meta: {}, modules: ${modules}, setup() {} };`,
      });
    let calls = 0;
    const low = leaf("low");
    const drift = kit("drift", () => ({ low: low({ a: ++calls }) }));
    const renamed = kit("renamed", () => ({ low: leaf(`low-${++calls}`) }));
    const issue = (where: string, expected: string, received: string, owner: string) => ({
      path: where,
      expected,
      received,
      owner,
    });
    const gives = "`modules()` that gives its modules";
    const record = "`modules()` that gives a record of slots";
    const stable = "`modules()` that gives the same modules for the same options";
    const endless = (name: string) => `"${name}" still changes them after 64 reads`;

    expect({
      throws: (await refusal([boom])).issues,
      rejects: (await refusal([late])).issues,
      noRecord: (await refusal([], { root: plain("() => 5") })).issues,
      noModule: (await refusal([], { root: plain("() => ({ a: 5 })") })).issues,
      options: (await refusal([drift])).issues,
      names: (await refusal([renamed])).issues,
    }).toEqual({
      throws: [
        issue("modules.0", gives, 'modules() of "boom" threw: no gravity.', "boom"),
        issue("modules.0.n", "a gravity", "none", "boom"),
      ],
      rejects: [issue("modules.0", gives, 'modules() of "late" threw: no network.', "late")],
      noRecord: [issue("local:plain", record, "5", "local:plain")],
      noModule: [
        issue(
          "local:plain.modules.a",
          "a module, called or bare, false or undefined",
          "5",
          "local:plain",
        ),
      ],
      options: [issue("modules.0", stable, endless("drift"), "drift")],
      names: [issue("modules.0", stable, endless("renamed"), "renamed")],
    });

    const chain = (level: number): GwenModuleBare =>
      kit(
        `level-${level}`,
        (): GwenBroughtModules => (level === 11 ? {} : { next: chain(level + 1) }),
      );
    ran = [];
    await setup([chain(0)]);
    expect(ran).toEqual(Array.from({ length: 12 }, (_, at) => `level-${11 - at}`));
  });

  it("failing modules past what a print shows", async () => {
    let calls = 0;
    const low = leaf("low");
    const drift = async (name: string, options: () => LeafOptions): Promise<string[]> => {
      const module = kit(name, () => ({ low: low(options()) }));
      return (await refusal([module])).issues.map((issue) => issue.received);
    };
    const endless = (name: string) => [`"${name}" still changes them after 64 reads`];

    expect({
      item: await drift("item", () => ({ list: [...Array<number>(100).fill(0), ++calls] })),
      text: await drift("text", () => ({ text: "x".repeat(10_000) + ++calls })),
    }).toEqual({ item: endless("item"), text: endless("text") });
  });

  it("local brings", async () => {
    const root = project({
      "src/modules/bringer.ts": `
        const child = Object.assign(() => ({ kind: "gwen:module-call", module: child }), {
          meta: { name: "child" },
          defaults: { n: 1 },
          setup(options, kit) { kit.addPlugin({ src: "child", options }); },
        });
        export default {
          meta: {},
          modules: () => ({ child }),
          setup(options, kit) { kit.addPlugin({ src: "bringer", options }); },
        };
      `.trim(),
    });

    const app = await setup([], { root });

    const own = app.pluginDeclarations.filter((each) => !each.src.startsWith("@gwenjs/"));
    expect(own.map((each) => [each.src, each.options])).toEqual([
      ["child", { n: 1 }],
      ["bringer", {}],
    ]);
  });

  it("brought tween section", async () => {
    const eight = kit("eight", () => ({ tween: tween({ poolSize: 8 }) }));
    const sixteen = kit("sixteen", () => ({ tween: tween({ poolSize: 16 }) }));
    const config = { tween: { poolSize: 64 } };

    expect({
      kit: tweenOptions(await setup([eight()])),
      section: tweenOptions(await setup([eight()], { config })),
      sectionSettles: tweenOptions(await setup([eight(), sixteen()], { config })),
      listed: tweenOptions(await setup([tween({ poolSize: 1 }), eight()])),
      listedAndSection: (await refusal([eight(), tween()], { config })).issues.map(
        (issue) => issue.path,
      ),
    }).toEqual({
      kit: { poolSize: 8 },
      section: { poolSize: 64 },
      sectionSettles: { poolSize: 64 },
      listed: { poolSize: 1 },
      listedAndSection: ["tween"],
    });
  });

  it("slot options at two levels", async () => {
    const low = leaf("low");
    const inner = defineGwenModule({
      meta: { name: "inner" },
      defaults: { n: 0 },
      modules: () => ({ low: low({ a: 1, b: 1 }) }),
      setup: (options) => record("inner", options),
    });
    const outer = defineGwenModule({
      meta: { name: "outer" },
      defaults: { n: 0 },
      modules: () => ({ inner: inner({ n: 7, modules: { low: { a: 3 } } }) }),
      setup: (options) => record("outer", options),
    });

    expect({
      kit: await outcome([outer()]),
      game: await outcome([
        outer({ n: 1, modules: { inner: { n: 2, modules: { low: { a: 5 } } } } }),
      ]),
    }).toEqual({
      kit: { low: { a: 3, b: 1 }, inner: { n: 7 }, outer: { n: 0 } },
      game: { low: { a: 5, b: 1 }, inner: { n: 2 }, outer: { n: 1 } },
    });
  });

  it("slot module replaced", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const inner = kit("inner", () => ({ low: low({ a: 1 }) }));
    const below = kit("below", () => ({ inner: changed(inner, { low: { b: 9 } }) }));
    const writer = kit("writer", () => ({
      below,
      inner: changed(inner, { low: other({ a: 2 }) }),
    }));
    const top = kit("top", () => ({ writer, inner: changed(inner, { low: { text: "t" } }) }));
    const far = kit("far", () => ({ other: other({ a: 9 }) }));
    const ranked = kit("ranked", () => ({ far, inner: changed(inner, { low: other({ a: 2 }) }) }));
    const brought = (options: object, sources: readonly object[]) => ({
      name: "other",
      options,
      broughtBy: "inner",
      brings: [],
      sources,
    });
    const byGame = (key: string, at: string) => ({ path: [key], from: "game", at });
    const by = (key: string, module: string, at: string) => ({
      path: [key],
      from: "module",
      module,
      at,
    });
    const slot = "modules.0.modules.low";
    const brings = [{ slot: "low", module: "other", at: slot }];
    const given = { name: "inner", options: {}, brings, sources: [] };
    const written = "modules.0.modules.writer.modules.inner.modules.low";
    const direct = "modules.0.modules.inner.modules.low";

    expect({
      called: await listed([changed(inner, { low: other({ b: 2 }) })]),
      bare: await listed([changed(inner, { low: other })]),
      above: await listed([top()]),
      ranked: await listed([ranked()]),
    }).toEqual({
      called: [brought({ b: 2 }, [byGame("b", `${slot}.b`)]), given],
      bare: [brought({}, []), given],
      above: expect.arrayContaining([
        brought({ a: 2, text: "t" }, [
          by("a", "writer", `${written}.a`),
          by("text", "top", `${direct}.text`),
        ]),
      ]),
      ranked: expect.arrayContaining([
        { ...brought({ a: 2 }, [by("a", "ranked", `${direct}.a`)]), broughtBy: "far" },
      ]),
    });
    expect(ran).not.toContain("low");
  });

  it("slot left empty", async () => {
    const other = leaf("other");
    const inner = kit("inner", () => ({ off: false, none: undefined }));
    const above = kit("above", () => ({
      inner: changed(inner, { off: other({ a: 3 }) }),
    }));
    const brought = (options: object, sources: readonly object[]) => ({
      name: "other",
      options,
      broughtBy: "inner",
      brings: [],
      sources,
    });
    const at = "modules.0.modules.none";
    const own = { path: ["a"], from: "game", at: `${at}.a` };
    const brings = [{ slot: "none", module: "other", at }];
    const kitWrite = "modules.0.modules.inner.modules.off.a";

    expect({
      options: await outcome([changed(inner, { off: { a: 1 }, none: { a: 1 } })]),
      module: await listed([changed(inner, { none: other({ a: 2 }) })]),
      ranked: await listed([above(), changed(inner, { off: { b: 1 } })]),
    }).toEqual({
      options: { inner: {} },
      module: [brought({ a: 2 }, [own]), { name: "inner", options: {}, brings, sources: [] }],
      ranked: expect.arrayContaining([
        brought({ a: 3, b: 1 }, [
          { path: ["a"], from: "module", module: "above", at: kitWrite },
          { path: ["b"], from: "game", at: "modules.1.modules.off.b" },
        ]),
      ]),
    });
  });

  it("slot change faults", async () => {
    const low = leaf("low");
    const inner = kit("inner", () => ({ low: low(), extra: false }));
    const boom = kit("boom", () => {
      throw new Error("no");
    });
    const faults = async (modules: GwenSlotOverrides) =>
      (await refusal([changed(inner, modules)])).issues;
    const issue = (where: string, expected: string, received: string, owner = "inner") => [
      { path: `modules.0.modules.${where}`, expected, received, owner },
    ];
    const value = "options of the slot, a module, or undefined";

    expect({
      unknown: await faults({ nope: {} }),
      leaf: await faults({ low: { modules: { x: { a: 1 } } } }),
      off: await faults({ low: false }),
      array: await faults({ low: [5] }),
      optional: await faults({
        low: optionalModule(async () => low(), { package: "@gwenjs/kit" }),
      }),
      modules: await faults({ low: { modules: [1] } }),
      threw: (await refusal([changed(boom, { low: {} })])).issues.length,
      faultless: await faults({ low: { a: 1 }, extra: undefined, nope: undefined }),
    }).toEqual({
      unknown: issue("nope", 'a slot of "inner": "low", "extra"', "{}"),
      leaf: issue("low.modules.x", 'no slot: "low" brings no module', '{"a":1}', "low"),
      off: issue("low", "options or a module: the slot is not optional", "false"),
      array: issue("low", value, "[5]"),
      optional: issue("low", value, '{"kind":"gwen:optional-slot","package":"@gwenjs/kit"}'),
      modules: issue("low.modules", "a record of slot changes", "[1]", "low"),
      threw: 1,
      faultless: [],
    });
  });

  it("slot changes disagree", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const third = leaf("third");
    const inner = kit("inner", () => ({ low: low() }));
    const writes = (name: string, change: object) =>
      kit(name, () => ({ inner: changed(inner, { low: change }) }));
    const a = writes("a", other);
    const b = writes("b", third);
    const c = writes("c", { a: 5 });
    const d = writes("d", other);
    const e = writes("e", low({ a: 1 }));
    const f = writes("f", low({ a: 2 }));
    const g = writes("g", low);
    const top = kit("top", () => ({ a, b, inner: changed(inner, { low: third }) }));
    const at = "modules.1.modules.inner.modules.low";

    expect((await refusal([a(), b()])).issues).toEqual([
      {
        path: at,
        expected:
          "one change: write `inner({ modules: { low: ... } })` in `modules`, `...` being a module",
        received: 'module "other" from "a", module "third" from "b"',
        owner: "b",
        conflictsWith: "a",
      },
    ]);
    expect({
      options: await outcome([a(), c()]),
      reversed: await outcome([c(), a()]),
      values: await outcome([e(), f()]),
      gameOptions: await outcome([a(), b(), changed(inner, { low: { a: 1 } })]),
      same: await outcome([a(), d()]),
      bare: await outcome([g(), e()]),
      kitAbove: await outcome([top()]),
      gameAbove: await outcome([a(), c(), changed(inner, { low: third })]),
    }).toEqual({
      options: [`${at} | module "other" from "a", {"a":5} from "c"`],
      reversed: [`${at} | {"a":5} from "c", module "other" from "a"`],
      values: [`${at}.a | 1 from "e", 2 from "f"`],
      gameOptions: [`${at} | module "other" from "a", module "third" from "b"`],
      same: { other: {}, inner: {}, a: {}, d: {} },
      bare: { low: { a: 1 }, inner: {}, g: {}, e: {} },
      kitAbove: { third: {}, inner: {}, a: {}, b: {}, top: {} },
      gameAbove: { third: {}, inner: {}, a: {}, c: {} },
    });
  });

  it("slot written twice by the game", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const third = leaf("third");
    const inner = kit("inner", () => ({ low: low() }));
    const outer = kit("outer", () => ({ inner }));
    const slot = (change: object) => changed(inner, { low: change });
    const deep = (change: object) => changed(outer, { inner: { modules: { low: change } } });
    const p = "modules.0.modules.low";
    const q = "modules.1.modules.low";
    const far = "modules.0.modules.inner.modules.low";

    expect({
      value: (await refusal([slot({ a: 1 }), low({ a: 2 })])).issues,
      module: (await refusal([deep(other), slot(third)])).issues,
    }).toEqual({
      value: [
        {
          path: `${p}.a`,
          expected: "one value: write the option once",
          received: "1 here, 2 at modules.1.a",
          owner: "low",
        },
      ],
      module: [
        {
          path: far,
          expected: "one module: write the slot once",
          received: `module "other" here, module "third" at ${q}`,
          owner: "inner",
        },
      ],
    });
    expect({
      listFirst: await outcome([low({ a: 2 }), slot({ a: 1 })]),
      nested: await outcome([slot({ rec: { x: 1 } }), low({ rec: { x: 2 } })]),
      twoSlots: await outcome([deep({ a: 1 }), slot({ a: 2 })]),
      moduleFirst: await outcome([deep(other), slot({ a: 5 })]),
      optionsFirst: await outcome([deep({ a: 5 }), slot(other)]),
      same: await outcome([deep({ a: 1 }), slot({ a: 1, b: 2 })]),
    }).toEqual({
      listFirst: ["modules.1.modules.low.a | 1 here, 2 at modules.0.a"],
      nested: [`${p}.rec.x | 1 here, 2 at modules.1.rec.x`],
      twoSlots: [`${far}.a | 1 here, 2 at ${q}.a`],
      moduleFirst: [`${far} | module "other" here, {"a":5} at ${q}`],
      optionsFirst: [`${far} | {"a":5} here, module "other" at ${q}`],
      same: { low: { a: 1, b: 2 }, inner: {}, outer: {} },
    });

    // Three writes: each pair counts, and one value is refused once, at the first slot.
    const [one, two] = [kit("one", () => ({ low })), kit("two", () => ({ low }))];
    const first = (change: object) => changed(one, { low: change });
    const next = (change: object) => changed(two, { low: change });
    expect({
      listed: await outcome([first({ b: 1 }), next({ a: 1 }), low({ a: 2 })]),
      slots: await outcome([first({ b: 1 }), next({ a: 1 }), slot({ a: 2 })]),
      once: await outcome([first({ a: 1 }), next({ a: 1 }), low({ a: 2 })]),
      agree: await outcome([first({ b: 1 }), next({ a: 1 }), low({ a: 1 })]),
    }).toEqual({
      listed: [`${q}.a | 1 here, 2 at modules.2.a`],
      slots: [`${q}.a | 1 here, 2 at modules.2.modules.low.a`],
      once: [`${p}.a | 1 here, 2 at modules.2.a`],
      agree: { low: { a: 1, b: 1 }, one: {}, two: {} },
    });
  });

  it("slot change walks on", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const inner = defineGwenModule({
      meta: { name: "inner" },
      defaults: { pick: 0 },
      modules: (options) => ({ low: options.pick === 1 ? other() : low() }),
      setup: (options) => record("inner", options),
    });
    const outer = kit("outer", () => ({ inner }));
    let calls = 0;
    const drift = kit("drift", () => ({ low: low({ a: ++calls }) }));
    const back: GwenModuleBare = kit("back", () => ({ outer }));

    expect({
      followed: await outcome([changed(outer, { inner: { pick: 1 } })]),
      limit: await outcome([changed(drift, { low: { b: 1 } })]),
      cycle: await outcome([changed(outer, { inner: back })]),
    }).toEqual({
      followed: { other: {}, inner: { pick: 1 }, outer: {} },
      limit: ['modules.0 | "drift" still changes them after 64 reads'],
      cycle: ['modules.0.modules.inner.modules.outer | "outer" brings "back" brings "outer"'],
    });
  });

  it("slot change in both list orders", async () => {
    const low = leaf("low");
    const other = leaf("other");
    const inner = kit("inner", () => ({ low: low() }));
    const outer = kit("outer", () => ({ inner: changed(inner, { low: other }) }));
    const result = { other: {}, inner: {}, outer: {} };

    expect({
      innerFirst: await outcome([inner(), outer()]),
      outerFirst: await outcome([outer(), inner()]),
    }).toEqual({ innerFirst: result, outerFirst: result });
  });

  it("slot change removes a cycle", async () => {
    const other = leaf("other");
    const one: GwenModuleBare = kit("one", () => ({ two }));
    const two: GwenModuleBare = kit("two", () => ({ one }));
    const top = kit("top", () => ({ one: changed(one, { two: other }) }));
    // The change is found after the cycle is.
    const mid = kit("mid", () => ({ top }));
    const far = kit("far", () => ({ mid }));
    const result = { other: {}, one: {}, top: {} };

    expect({
      without: (await refusal([one()])).issues.length,
      after: await outcome([one(), top()]),
      before: await outcome([top(), one()]),
      late: await outcome([one(), far()]),
    }).toEqual({
      without: 1,
      after: result,
      before: result,
      late: { ...result, mid: {}, far: {} },
    });
  });

  it("kit over kit", async () => {
    const low = leaf("low");
    const a = kit("a", () => ({ low: low({ a: 900 }) }));
    const b = kit("b", () => ({ low: low({ a: 300 }) }));
    const mid = kit("mid", () => ({ a }));
    const far = kit("far", () => ({ mid, low: low({ a: 5 }) }));
    const both = kit("both", () => ({ a, b, low: low({ a: 5 }) }));
    const none = kit("none", () => ({ a, b, low }));
    const one = kit("one", () => ({ a, low: low({ a: 5 }) }));

    expect({
      indirect: await outcome([far]),
      game: await outcome([far, low({ a: 1 })]),
      both: await outcome([both]),
      none: await outcome([none]),
      one: await outcome([one, b]),
    }).toEqual({
      indirect: { low: { a: 5 }, a: {}, mid: {}, far: {} },
      game: { low: { a: 1 }, a: {}, mid: {}, far: {} },
      both: { low: { a: 5 }, a: {}, b: {}, both: {} },
      none: ['modules.0.modules.b.modules.low.a | 900 from "a", 300 from "b"'],
      one: [
        'modules.1.modules.low.a | 5 from "one", 300 from "b"',
        'modules.0.modules.a.modules.low.a | 300 from "b", 900 from "a"',
      ],
    });
  });

  it("app lists modules", async () => {
    const low = defineGwenModule<LeafOptions>({
      meta: { name: "low" },
      defaults: { b: 2 },
      setup() {},
    });
    const first = kit("first", () => ({ low: low({ a: 1 }) }));
    const second = kit("second", () => ({ low, tween: tween({ poolSize: 8 }), off: false }));
    const root = project({ "src/modules/here.ts": "export default { meta: {}, setup() {} };" });
    expect(new GwenApp().modules).toStrictEqual([]);

    const app = await setup([first, second], { root });
    const slot = (name: string, module: string, index: number) => ({
      slot: name,
      module,
      at: `modules.${index}.modules.${name}`,
    });
    const eight = (index: number) => ({
      name: "@gwenjs/core:tween",
      options: { poolSize: 8 },
      broughtBy: "second",
      brings: [],
      sources: [
        {
          path: ["poolSize"],
          from: "module",
          module: "second",
          at: `modules.${index}.modules.tween.poolSize`,
        },
      ],
    });
    const b = { path: ["b"], from: "default" };
    const kitA = { path: ["a"], from: "module", module: "first", at: "modules.0.modules.low.a" };
    const none = { brings: [], sources: [] };
    const secondAt = (index: number) => ({
      name: "second",
      options: {},
      brings: [slot("low", "low", index), slot("tween", "@gwenjs/core:tween", index)],
      sources: [],
    });

    expect(app.modules).toStrictEqual([
      eight(1),
      { name: "low", options: { b: 2, a: 1 }, broughtBy: "first", brings: [], sources: [b, kitA] },
      { name: "first", options: {}, brings: [slot("low", "low", 0)], sources: [] },
      secondAt(1),
      { name: "local:here", options: {}, ...none },
    ]);
    expect(app.modules).not.toBe(app.modules);
    expect((await setup([second, low({ a: 4 })])).modules).toStrictEqual([
      eight(0),
      {
        name: "low",
        options: { b: 2, a: 4 },
        brings: [],
        sources: [b, { path: ["a"], from: "game", at: "modules.1.a" }],
      },
      secondAt(0),
    ]);
    expect((await setup([tween])).modules).toStrictEqual([
      {
        name: "@gwenjs/core:tween",
        options: { poolSize: 256 },
        brings: [],
        sources: [{ path: ["poolSize"], from: "default" }],
      },
    ]);
  });
});
