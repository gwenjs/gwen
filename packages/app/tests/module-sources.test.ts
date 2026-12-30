/**
 * @file `GwenApp.modules` says who brings each module and who gave each final option, through
 * `GwenApp`. Every value of `options` has one source, and a `game` source names its place in the
 * config.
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
import { afterEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import { install, library, manifest } from "./package-fixture.js";

type Entry = GwenModuleCall | GwenModuleBare;
type Module = GwenApp["modules"][number] | undefined;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A module that brings none. */
function leaf(name: string, defaults: Record<string, unknown> = {}) {
  return defineGwenModule<Record<string, unknown>>({ meta: { name }, defaults, setup() {} });
}

/** A module that brings the slots `brings` gives. */
function kit(name: string, brings: () => GwenBroughtModules) {
  return defineGwenModule({ meta: { name }, modules: brings, setup() {} });
}

/** The call of `module` with the key `modules`. */
function changed(module: GwenModuleBare, modules: GwenSlotOverrides): GwenModuleCall {
  return { ...module(), modules };
}

/** The package of each optional slot here: `packages/app` lists it and has it installed. */
const FROM = { package: "@gwenjs/kit" };

/** A project root with one local module, `src/modules/here.ts`. */
function localProject(text: string): string {
  const root = mkdtempSync(path.join(tmpdir(), "gwen-module-sources-"));
  roots.push(root);
  mkdirSync(path.join(root, "src/modules"), { recursive: true });
  writeFileSync(path.join(root, "src/modules/here.ts"), text);
  return root;
}

async function setup(
  modules: readonly Entry[],
  config: Record<string, unknown> = {},
  root?: string,
): Promise<GwenApp> {
  const app = new GwenApp();
  const local = root === undefined ? { localModulesDir: false as const } : {};
  const resolved = resolveLoadedConfig({ ...config, ...local, modules: [...modules] });
  await app.setupModules(resolved, root === undefined ? {} : { root });
  return app;
}

const named = (app: GwenApp, name: string): Module =>
  app.modules.find((each) => each.name === name);

/** The sources of a module, sorted by path. */
function sourcesOf(module: Module) {
  const text = (keys: readonly string[]) => JSON.stringify(keys);
  return [...(module?.sources ?? [])].sort((a, b) => text(a.path).localeCompare(text(b.path)));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The keys of each final value of `options`, sorted. An `undefined` is no value. */
function finalPaths(options: unknown): string[] {
  const walk = (value: unknown, keys: readonly string[]): string[] => {
    const entries = isRecord(value)
      ? Object.entries(value).filter(([, each]) => each !== undefined)
      : [];
    if (entries.length > 0) return entries.flatMap(([key, each]) => walk(each, [...keys, key]));
    return keys.length === 0 ? [] : [JSON.stringify(keys)];
  };
  return walk(options, []).sort();
}

const pathsOf = (module: Module): string[] =>
  sourcesOf(module).map((source) => JSON.stringify(source.path));

const member = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

/**
 * The value written in the config at each `game` source of `module`: `at` is the writer's place,
 * `modules.<n>` with its slots or a section, then the keys of the option.
 */
function writtenAt(modules: readonly Entry[], config: Record<string, unknown>, module: Module) {
  return sourcesOf(module).flatMap((source) => {
    if (source.from !== "game") return [];
    const place = source.at.slice(0, -(source.path.join(".").length + 1)).split(".");
    const [first = "", second = "", ...slots] = place;
    let written: unknown = first === "modules" ? modules[Number(second)] : config[first];
    for (const slot of slots.filter((_, index) => index % 2 === 1)) {
      written = member(member(written, "modules"), slot);
    }
    if (member(written, "kind") === "gwen:module-call") written = member(written, "options");
    return [source.path.reduce(member, written)];
  });
}

/** The final values of the options whose source is the game. */
function gameValues(module: Module): unknown[] {
  return sourcesOf(module).flatMap((source) =>
    source.from === "game" ? [source.path.reduce(member, module?.options)] : [],
  );
}

describe("the slots and the sources of GwenApp.modules", () => {
  it("brings lists the live slots with their place", async () => {
    const low = leaf("low");
    const mid = kit("mid", () => ({ deep: low }));
    const first = kit("first", () => ({
      mid,
      off: false,
      none: undefined,
      lazy: optionalModule(async () => leaf("lazy"), FROM),
      cut: optionalModule(async () => leaf("cut"), FROM),
      swap: leaf("swapped"),
    }));
    const game = [changed(first, { cut: false, swap: leaf("better") })];
    const root = localProject(
      `
        const child = Object.assign(() => ({ kind: "gwen:module-call", module: child }), {
          meta: { name: "child" },
          setup() {},
        });
        export default { meta: {}, modules: () => ({ child }), setup() {} };
      `.trim(),
    );
    // The package of the slots, listed and installed in this game too.
    manifest(root, { dependencies: { [FROM.package]: "1.0.0" } });
    install(root, library(FROM.package, "1.0.0"));
    const app = await setup(game, {}, root);
    const off = kit("off", () => ({ inner: changed(first, { lazy: false }) }));
    const back = changed(off, { inner: { modules: { lazy: {} } } });
    const slotsOf = async (modules: readonly Entry[]) =>
      named(await setup(modules), "first")?.brings?.map((slot) => slot.slot);
    const at = "modules.0.modules";

    expect({
      brings: Object.fromEntries(app.modules.map((each) => [each.name, each.brings])),
      off: await slotsOf([off()]),
      back: await slotsOf([back]),
    }).toStrictEqual({
      brings: {
        low: [],
        mid: [{ slot: "deep", module: "low", at: `${at}.mid.modules.deep` }],
        lazy: [],
        better: [],
        first: [
          { slot: "mid", module: "mid", at: `${at}.mid` },
          { slot: "lazy", module: "lazy", at: `${at}.lazy` },
          { slot: "swap", module: "better", at: `${at}.swap` },
        ],
        child: [],
        "local:here": [{ slot: "child", module: "child", at: "local:here.modules.child" }],
      },
      off: ["mid", "cut", "swap"],
      back: ["mid", "lazy", "cut", "swap"],
    });
  });

  it("sources hold one entry for each final value", async () => {
    const low = leaf("low", {
      n: 1,
      text: "a",
      flag: true,
      nil: null,
      list: [1, 2],
      empty: {},
      "a.b": 2,
      rec: { x: 1, deep: { z: 0 } },
      unset: undefined,
    });
    const bare = leaf("bare");
    const one = kit("one", () => ({ low: low({ list: [3], rec: { x: 2 } }), bare }));
    const app = await setup([changed(one, { low: { "a.b": 5, nil: null } })]);
    const module = named(app, "low");
    const paths = [
      ["a.b"],
      ["empty"],
      ["flag"],
      ["list"],
      ["n"],
      ["nil"],
      ["rec", "deep", "z"],
      ["rec", "x"],
      ["text"],
    ];

    expect(pathsOf(module)).toEqual(paths.map((keys) => JSON.stringify(keys)));
    expect(pathsOf(module)).toEqual(finalPaths(module?.options));
    expect(named(app, "bare")?.sources).toStrictEqual([]);
    expect(named(app, "one")?.sources).toStrictEqual([]);
  });

  it("the source of a value is its winning author", async () => {
    const low = leaf("low", { base: 0, size: 1 });
    const inner = kit("inner", () => ({ low: low({ over: 1, equal: 3, base: 0 }) }));
    const outer = kit("outer", () => ({
      inner,
      low: low({ over: 2, equal: 3, tied: 4, game: 1 }),
    }));
    const computed = defineGwenModule({
      meta: { name: "computed" },
      defaults: { gain: 4 },
      modules: ({ gain = 0 }: { gain?: number }) => ({ low: low({ computed: gain * 2 }) }),
      setup() {},
    });
    const other = kit("other", () => ({ low: low({ tied: 4 }) }));
    const double = kit("double", () => ({ one: low({ twice: 1 }), two: low({ twice: 1 }) }));
    const game = [
      changed(outer, { low: { game: 9, listed: 1, slotted: 1, "a.b": 2 } }),
      computed({ gain: 5 }),
      changed(other, { low: { slotted: 1 } }),
      double(),
      low({ listed: 1 }),
    ];
    const module = named(await setup(game), "low");
    const byModule = (keys: string, by: string, at: string) => ({
      path: [keys],
      from: "module",
      module: by,
      at: `${at}.${keys}`,
    });
    const byGame = (keys: string, at: string) => ({
      path: [keys],
      from: "game",
      at: `${at}.${keys}`,
    });

    expect(sourcesOf(module)).toStrictEqual([
      byGame("a.b", "modules.0.modules.low"),
      byModule("base", "inner", "modules.0.modules.inner.modules.low"),
      byModule("computed", "computed", "modules.1.modules.low"),
      byModule("equal", "outer", "modules.0.modules.low"),
      byGame("game", "modules.0.modules.low"),
      byGame("listed", "modules.4"),
      byModule("over", "outer", "modules.0.modules.low"),
      { path: ["size"], from: "default" },
      byGame("slotted", "modules.0.modules.low"),
      byModule("tied", "outer", "modules.0.modules.low"),
      byModule("twice", "double", "modules.3.modules.one"),
    ]);
    expect(pathsOf(module)).toEqual(finalPaths(module?.options));
    expect(writtenAt(game, {}, module)).toEqual(gameValues(module));
    expect(gameValues(module)).toEqual([2, 9, 1, 1]);

    const unranked = named(await setup([other(), outer()]), "low");
    expect(sourcesOf(unranked).find((source) => source.path[0] === "tied")).toStrictEqual(
      byModule("tied", "other", "modules.0.modules.low"),
    );
  });

  it("defaults and the section of a default module have sources", async () => {
    const listed = leaf("listed", { a: 1, rec: { x: 2 } });
    const brought = leaf("brought", { b: 3 });
    const one = kit("one", () => ({ brought, tween: tween({ poolSize: 8 }) }));
    const game = [one(), listed];
    const config = { tween: { poolSize: 16 } };
    const app = await setup(game, config);
    const section = named(app, "@gwenjs/core:tween");

    expect({
      listed: sourcesOf(named(app, "listed")),
      brought: sourcesOf(named(app, "brought")),
      section: sourcesOf(section),
      alone: sourcesOf(named(await setup([tween]), "@gwenjs/core:tween")),
    }).toStrictEqual({
      listed: [
        { path: ["a"], from: "default" },
        { path: ["rec", "x"], from: "default" },
      ],
      brought: [{ path: ["b"], from: "default" }],
      section: [{ path: ["poolSize"], from: "game", at: "tween.poolSize" }],
      alone: [{ path: ["poolSize"], from: "default" }],
    });
    expect(pathsOf(section)).toEqual(finalPaths(section?.options));
    expect(writtenAt(game, config, section)).toEqual([16]);
    expect(gameValues(section)).toEqual([16]);
  });

  it("a record by name keeps the source of each name", async () => {
    const input = leaf("input");
    const play = kit("play", () => ({ input: input({ contexts: { play: { keys: ["w"] } } }) }));
    const game = [play(), input({ contexts: { menu: { keys: ["m"] } } })];
    const module = named(await setup(game), "input");

    expect(module?.options).toStrictEqual({
      contexts: { play: { keys: ["w"] }, menu: { keys: ["m"] } },
    });
    expect(sourcesOf(module)).toStrictEqual([
      { path: ["contexts", "menu", "keys"], from: "game", at: "modules.1.contexts.menu.keys" },
      {
        path: ["contexts", "play", "keys"],
        from: "module",
        module: "play",
        at: "modules.0.modules.input.contexts.play.keys",
      },
    ]);
    expect(pathsOf(module)).toEqual(finalPaths(module?.options));
    expect(writtenAt(game, {}, module)).toEqual([["m"]]);
  });
});
