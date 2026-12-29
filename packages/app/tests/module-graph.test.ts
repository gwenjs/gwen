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
    const outer = kit("outer", () => ({ a, low: low({ rec: { x: 5 } }) }));
    const issue = (where: string, received: string, owner: string) => ({
      path: `${where}.rec.x`,
      expected: "one value: list the module in `modules` with that option",
      received,
      owner,
    });

    expect({
      beside: await refusal([a(), b()]),
      otherOption: (await refusal([a(), b(), low({ a: 1 })])).issues,
      above: (await refusal([outer()])).issues,
      ran,
    }).toEqual({
      beside: {
        code: "APP:CONFIG_INVALID",
        issues: [issue("modules.1.modules.low", '900 from "kit-a", 300 from "kit-b"', "kit-b")],
      },
      otherOption: [issue("modules.1.modules.low", '900 from "kit-a", 300 from "kit-b"', "kit-b")],
      above: [
        issue("modules.0.modules.a.modules.low", '5 from "outer", 900 from "kit-a"', "kit-a"),
      ],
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

  it("slot change refused", async () => {
    let loads = 0;
    const low = leaf("low");
    const other = leaf("other");
    const inner = defineGwenModule({
      meta: { name: "inner" },
      modules: () => ({ low: low() }),
      setup: (options) => record("inner", options),
    });
    const outer = defineGwenModule({
      meta: { name: "outer" },
      modules: () => ({ inner: inner({ modules: { low: other } }) }),
      setup() {},
    });
    const lazy = kit("lazy", () => ({
      extra: optionalModule(async () => {
        loads += 1;
        return low();
      }),
    }));
    const later = "list the module in `modules` with its options; slot changes come with #2060";
    const issue = (where: string, received: string, owner: string) => ({
      path: where,
      expected: later,
      received,
      owner,
    });

    expect({
      game: await refusal([inner({ modules: { low: { a: 2 } } })]),
      kitCall: (await refusal([outer()])).issues,
      optional: (await refusal([lazy()])).issues,
      loads,
      ran,
    }).toEqual({
      game: {
        code: "APP:CONFIG_INVALID",
        issues: [issue("modules.0.modules.low", '{"a":2}', "inner")],
      },
      kitCall: [issue("modules.0.modules.inner.modules.low", "[function]", "inner")],
      optional: [issue("modules.0.modules.extra", "an optional slot", "lazy")],
      loads: 0,
      ran: [],
    });

    await setup([{ ...inner(), modules: { low: undefined } }]);
    expect(ran).toEqual(["low", "inner"]);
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
    const eight = {
      name: "@gwenjs/core:tween",
      options: { poolSize: 8 },
      broughtBy: "second",
    };

    expect(app.modules).toStrictEqual([
      eight,
      { name: "low", options: { b: 2, a: 1 }, broughtBy: "first" },
      { name: "first", options: {} },
      { name: "second", options: {} },
      { name: "local:here", options: {} },
    ]);
    expect(app.modules).not.toBe(app.modules);
    expect((await setup([second, low({ a: 4 })])).modules).toStrictEqual([
      eight,
      { name: "low", options: { b: 2, a: 4 } },
      { name: "second", options: {} },
    ]);
    expect((await setup([tween])).modules).toStrictEqual([
      { name: "@gwenjs/core:tween", options: { poolSize: 256 } },
    ]);
  });
});
