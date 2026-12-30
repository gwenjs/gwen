/**
 * @file Kits that disagree, and the lists of the kits that the game replaces, through `GwenApp`.
 */

import tween from "@gwenjs/core/tween/module";
import {
  defineGwenModule,
  optionalModule,
  type GwenBroughtModules,
  type GwenModuleBare,
  type GwenModuleCall,
} from "@gwenjs/kit/module";
import type { GwenSlotOverrides } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";

type Entry = GwenModuleCall | GwenModuleBare;

interface Options {
  "a.b"?: number;
  a?: number;
  rec?: { x?: number; list?: { id: number }[] };
  list?: number[];
  v?: number;
}

/** A module that brings none. */
function leaf(name: string, got: Map<string, object> = new Map()) {
  return defineGwenModule<Options>({
    meta: { name },
    setup: (options) => void got.set(name, { ...options }),
  });
}

/** A module that brings the slots `brings` gives. */
function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({ meta: { name }, modules: brings, setup() {} });
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

async function setup(modules: readonly Entry[], config: object = {}): Promise<GwenApp> {
  const app = new GwenApp();
  const user = { ...config, localModulesDir: false as const, modules: [...modules] };
  await app.setupModules(resolveLoadedConfig(user));
  return app;
}

/** The refusal of a game: its code and its issues. A game that is accepted has neither. */
async function refusal(modules: readonly Entry[], config?: object) {
  try {
    await setup(modules, config);
    return { code: undefined, issues: [] };
  } catch (error) {
    if (!(error instanceof GwenAppConfigError)) throw error;
    return { code: error.code, issues: error.issues };
  }
}

async function expectedOf(modules: readonly Entry[], config?: object): Promise<string[]> {
  return (await refusal(modules, config)).issues.map((issue) => issue.expected);
}

/** The package of each optional slot here: `packages/app` lists it and has it installed. */
const FROM = { package: "@gwenjs/kit" };

describe("kits that disagree", () => {
  it("two values give a line", async () => {
    const child = leaf("@t/my-kit");
    const a = kit("kit-a", () => ({ low: child({ rec: { x: 900 }, "a.b": 1 }) }));
    const b = kit("kit-b", () => ({ low: child({ rec: { x: 300 }, "a.b": 2 }) }));
    const conflict = (option: string, line: string, received: string) => ({
      path: `modules.1.modules.low.${option}`,
      expected: `one value: write \`myKit(${line})\` in \`modules\``,
      received,
      owner: "kit-b",
      conflictsWith: "kit-a",
    });

    expect(await refusal([a(), b()])).toEqual({
      code: "APP:CONFIG_CONFLICT",
      issues: [
        conflict("rec.x", "{ rec: { x: ... } }", '900 from "kit-a", 300 from "kit-b"'),
        conflict("a.b", '{ "a.b": ... }', '1 from "kit-a", 2 from "kit-b"'),
      ],
    });
    // One module that brings it twice: its two slots say which value is where.
    const twice = kit("two", () => ({ x: child({ a: 1 }), y: child({ a: 2 }) }));
    expect((await refusal([twice()])).issues.map((issue) => issue.received)).toEqual([
      '1 from "two" at modules.0.modules.x, 2 from "two" at modules.0.modules.y',
    ]);
    const own = await refusal([changed(a, { low: { a: 1 } }), child({ a: 2 })]);
    expect(own).toEqual({
      code: "APP:CONFIG_INVALID",
      issues: [expect.objectContaining({ expected: "one value: write the option once" })],
    });
  });

  it("a written section gets the section line", async () => {
    const eight = kit("eight", () => ({ tween: tween({ poolSize: 8 }) }));
    const sixteen = kit("sixteen", () => ({ tween: tween({ poolSize: 16 }) }));
    const section = "one value: write `tween: { poolSize: ... }` in the config";
    const list = "one value: write `tween({ poolSize: ... })` in `modules`";

    expect({
      section: await expectedOf([eight(), sixteen()], { tween: {} }),
      none: await expectedOf([eight(), sixteen()]),
      // A listed default module reads no section: the line is the one of `modules`.
      listed: await expectedOf([eight(), sixteen(), tween()], { tween: {} }),
    }).toEqual({
      section: [section],
      none: [list],
      listed: expect.arrayContaining([list]),
    });
    const app = await setup([eight(), sixteen()], { tween: { poolSize: 4 } });
    const plugin = app.pluginDeclarations.find((each) => each.export === "TweenPlugin");
    expect(plugin?.options).toEqual({ poolSize: 4 });
  });

  it("a value line ends it", async () => {
    const got = new Map<string, object>();
    const low = leaf("low", got);
    const a = kit("kit-a", () => ({ low: low({ rec: { x: 900 } }) }));
    const b = kit("kit-b", () => ({ low: low({ rec: { x: 300 } }) }));
    const same = kit("kit-c", () => ({ low: low({ rec: { x: 900 } }) }));
    const options = async (modules: readonly Entry[]) => {
      await setup(modules);
      return got.get("low");
    };

    expect(await expectedOf([a(), b()])).toEqual([
      "one value: write `low({ rec: { x: ... } })` in `modules`",
    ]);
    expect({
      list: await options([a(), b(), low({ rec: { x: 1 } })]),
      slot: await options([changed(a, { low: { rec: { x: 2 } } }), b()]),
      above: await options([kit("top", () => ({ a, b, low: low({ rec: { x: 3 } }) }))()]),
      twice: await options([a(), same()]),
    }).toEqual({
      list: { rec: { x: 1 } },
      slot: { rec: { x: 2 } },
      above: { rec: { x: 3 } },
      twice: { rec: { x: 900 } },
    });
  });

  it("a slot line ends it", async () => {
    const got = new Map<string, object>();
    const low = leaf("low");
    const other = leaf("other");
    const last = leaf("last", got);
    const third = kit("@t/third", () => ({ "my-slot": low() }));
    const a = kit("kit-a", () => ({ third: changed(third, { "my-slot": other }) }));
    const b = kit("kit-b", () => ({ third: changed(third, { "my-slot": last }) }));

    expect(await refusal([a(), b()])).toEqual({
      code: "APP:CONFIG_CONFLICT",
      issues: [
        {
          path: "modules.1.modules.third.modules.my-slot",
          expected:
            'one change: write `third({ modules: { "my-slot": ... } })` in `modules`, `...` being a module',
          received: 'module "other" from "kit-a", module "last" from "kit-b"',
          owner: "kit-b",
          conflictsWith: "kit-a",
        },
      ],
    });
    await setup([a(), b(), changed(third, { "my-slot": last })]);
    expect(got.has("last")).toBe(true);
  });

  it("two core builds name the kits", async () => {
    const built = (name: string, id: string) =>
      defineGwenModule({ meta: { name, coreBuild: { id } }, setup() {} });
    const two = built("p2", "physics2d");
    const three = built("p3", "physics3d");
    const a = kit("kit-a", () => ({ two }));
    const mid = kit("mid", () => ({ three }));
    const top = kit("top", () => ({ mid }));
    const issue = (first: string) =>
      expect.objectContaining({
        path: "engine.variant",
        received: `${first} declares "physics2d", "p3" (brought by "mid", brought by "top") declares "physics3d"`,
        conflictsWith: "p2",
      });

    expect({
      brought: await refusal([a(), top()]),
      listed: await refusal([two(), top()]),
    }).toEqual({
      brought: { code: "APP:CONFIG_CONFLICT", issues: [issue('"p2" (brought by "kit-a")')] },
      listed: { code: "APP:CONFIG_CONFLICT", issues: [issue('"p2"')] },
    });
  });
});

describe("the lists of the kits that the game replaces", () => {
  const low = defineGwenModule<Options>({
    meta: { name: "low" },
    defaults: { list: [0] },
    setup() {},
  });
  const report = async (modules: readonly Entry[], config?: object) =>
    (await setup(modules, config)).replacedLists;
  const entry = (path: string, ...lost: [string, unknown[]][]) => ({
    path,
    lost: lost.map(([module, items]) => ({ module, items })),
  });

  it("a replaced list is reported", async () => {
    const a = kit("kit-a", () => ({
      low: low({ list: [1, 2], rec: { list: [{ id: 1 }, { id: 2 }] } }),
    }));
    const b = kit("kit-b", () => ({ low: low({ list: [3] }) }));
    const none = kit("none", () => ({ low: low({ list: [] }) }));
    const own = defineGwenModule<Options>({
      meta: { name: "@gwenjs/core:tween", configKey: "tween" },
      setup() {},
    });
    const tweens = kit("tweens", () => ({ tween: own({ list: [1] }) }));
    const two = kit("two", () => ({ x: low({ list: [1, 5] }), y: low({ list: [2, 5] }) }));
    const at = "modules.0.modules.low";
    const app = await setup([changed(a, { low: { list: [2, 9], rec: { list: [{ id: 2 }] } } })]);

    expect({
      before: new GwenApp().replacedLists,
      slot: app.replacedLists,
      listed: await report([a(), b(), low({ list: [] })]),
      twice: await report([changed(a, { low: { list: [1] } }), low({ list: [1] })]),
      section: await report([tweens()], { tween: { list: [9] } }),
      reordered: await report([changed(a, { low: { list: [2, 1, 5] } })]),
      empty: await report([changed(none, { low: { list: [1] } })]),
      slots: await report([two(), low({ list: [] })]),
      defaults: await report([low({ list: [9] })]),
    }).toEqual({
      before: [],
      slot: [entry(`${at}.list`, ["kit-a", [1]]), entry(`${at}.rec.list`, ["kit-a", [{ id: 1 }]])],
      listed: [entry("modules.2.list", ["kit-a", [1, 2]], ["kit-b", [3]])],
      twice: [entry("modules.1.list", ["kit-a", [2]])],
      section: [entry("tween.list", ["tweens", [1]])],
      reordered: [],
      empty: [],
      slots: [entry("modules.1.list", ["two", [1, 5, 2]])],
      defaults: [],
    });
    expect(app.replacedLists).not.toBe(app.replacedLists);
  });

  it("slot calls and chains report live lists", async () => {
    const other = leaf("other");
    const a = kit("kit-a", () => ({ low: low({ list: [1] }) }));
    const option = kit("top", () => ({ a: changed(a, { low: { list: [2] } }) }));
    const call = kit("top", () => ({ a: changed(a, { low: low({ list: [2] }) }) }));
    const full = kit("kit", () => ({ low: low({ list: [1, 2], v: 1 }) }));
    const lazy = kit("lazy", () => ({ low: optionalModule(async () => low({ list: [1] }), FROM) }));
    const mid = kit("mid", () => ({ lazy: changed(lazy, { low: low({ list: [2] }) }) }));
    const off = kit("off", () => ({ mid, lazy: changed(lazy, { low: false }) }));
    // Two kits neither above the other, one of them with another module: the game settles.
    const base = kit("base", () => ({ low: low() }));
    const swap = kit("swap", () => ({ base: changed(base, { low: other }) }));
    const keep = kit("keep", () => ({ base: changed(base, { low: low({ list: [4] }) }) }));
    const opt = kit("opt", () => ({ low: optionalModule(async () => low(), FROM) }));
    const offk = kit("offk", () => ({ opt: changed(opt, { low: false }) }));
    const on = kit("on", () => ({ opt: changed(opt, { low: low({ list: [4] }) }) }));
    const plain = kit("plain", () => ({ base: changed(base, { low: { list: [4] } }) }));
    // Above the swap: its options are for the module the swap puts.
    const over = kit("over", () => ({ swap, base: changed(base, { low: { list: [4] } }) }));
    const given = { low: low({ list: [9] }) };
    let loads = 0;
    const counted = kit("counted", () => ({
      low: optionalModule(async () => {
        loads += 1;
        return low({ list: [1] });
      }, FROM),
    }));
    const under = entry("modules.0.modules.low.list", ["kit", [1, 2]]);
    const top = [entry("modules.1.list", ["top", [2]])];

    expect({
      option: await report([option(), low({ list: [3] })]),
      call: await report([call(), low({ list: [3] })]),
      gameOverCall: await report([changed(call, { a: { modules: { low: low({ list: [9] }) } } })]),
      plain: await report([changed(full, { low: { list: [9] } })]),
      same: await report([changed(full, { low: low({ list: [9] }) })]),
      noList: await report([changed(full, { low: low() })]),
      another: await report([changed(full, { low: other({ list: [9] }) })]),
      settled: await report([swap(), keep(), changed(base, { low: low({ list: [9] }) })]),
      overOff: await report([offk(), on(), changed(opt, given)]),
      overPlain: await report([swap(), plain(), changed(base, given)]),
      overSwap: await report([over(), changed(base, given)]),
      // The game gives the optional slot its module: `load` stays unrun, its list unread.
      unloaded: await report([changed(counted, { low: low({ list: [9] }) })]),
      loads,
      off: await report([changed(lazy, { low: false })]),
      offUnder: await report([changed(off, { lazy: { modules: { low: low({ list: [9] }) } } })]),
    }).toEqual({
      option: top,
      call: top,
      gameOverCall: [entry("modules.0.modules.a.modules.low.list", ["top", [2]])],
      plain: [under],
      same: [under],
      noList: [],
      another: [],
      settled: [entry("modules.2.modules.low.list", ["keep", [4]])],
      overOff: [entry("modules.2.modules.low.list", ["on", [4]])],
      overPlain: [entry("modules.2.modules.low.list", ["plain", [4]])],
      overSwap: [],
      unloaded: [],
      loads: 0,
      off: [],
      offUnder: [],
    });
  });
});
