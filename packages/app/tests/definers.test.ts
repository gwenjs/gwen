/**
 * @file `definers` of a module: read with no `setup`, checked for shape, and listed by
 * `GwenApp.definers`.
 */

import path from "node:path";
import { defineGwenModule, optionalModule, type GwenModuleBare } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";
import { manifest, removeFolders, tempFolder, writeFileIn } from "./package-fixture.js";

afterEach(removeFolders);

/** A game with no dependency and no local module. */
function emptyGame(): string {
  return manifest(tempFolder(), { dependencies: {} });
}

/** A module that declares `definers`, which may be any value, as plain JavaScript gives. */
function declaring(name: string, definers: unknown, setups: string[] = []) {
  const extra: object = { definers };
  return defineGwenModule({ meta: { name }, setup: () => void setups.push(name), ...extra });
}

const actor = { call: "defineEnemy", from: "tint-kit", makes: "actor" };
const scene = { call: "defineLevel", from: "tint-kit", makes: "scene" };
const KINDS = [
  "scene",
  "actor",
  "system",
  "prefab",
  "query",
  "component",
  "layout",
  "zone",
] as const;

/** `first-kit`, then `second-kit`, one for each value of `definers`. */
function kits(declared: readonly unknown[], setups: string[] = []) {
  return declared.map((definers, index) =>
    declaring(index === 0 ? "first-kit" : "second-kit", definers, setups),
  );
}

async function read(modules: readonly GwenModuleBare[], root: string) {
  const app = new GwenApp();
  const config = resolveLoadedConfig({ modules: [...modules] });
  const error: unknown = await app.setupModules(config, { root }).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  return { app, config, error };
}

/** The issues of a refused setup, the same from `inspect`, with no `setup` run. */
async function refused(...declared: readonly unknown[]): Promise<readonly GwenConfigIssue[]> {
  const root = emptyGame();
  const setups: string[] = [];
  const { config, error, app } = await read(kits(declared, setups), root);
  expect({ declared, error }).toEqual({ declared, error: expect.any(GwenAppConfigError) });
  const { issues } = await app.inspect(config, { root });
  expect(error).toMatchObject({ code: "APP:CONFIG_INVALID", issues });
  expect(setups).toStrictEqual([]);
  return issues;
}

/** Each value of `definers` gives one issue, at the path after `definers`. */
async function expectOneIssue(wrong: readonly (readonly [unknown, string])[]): Promise<void> {
  for (const [definers, at] of wrong) {
    const issue = {
      path: `first-kit.definers${at}`,
      expected: expect.any(String),
      received: expect.any(String),
      owner: "first-kit",
    };
    expect({ definers, issues: await refused(definers) }).toEqual({ definers, issues: [issue] });
  }
}

/** The definers `GwenApp` lists for modules that are accepted. */
async function accepted(...declared: readonly unknown[]) {
  const { app, error } = await read(kits(declared), emptyGame());
  expect(error).toBeUndefined();
  return app.definers;
}

function without(field: "call" | "from" | "makes"): object {
  const entry: Partial<typeof actor> = { ...actor };
  delete entry[field];
  return entry;
}

describe("definers", () => {
  it("lists module definers", async () => {
    const root = emptyGame();
    writeFileIn(
      path.join(root, "src", "modules"),
      "score.ts",
      'export default { meta: {}, setup() {}, definers: [{ call: "defineScore", from: "score-kit", makes: "system" }] };',
    );
    const curve = { call: "defineCurve", from: "curve-kit", makes: "component", takesName: true };
    const boss = { ...actor, call: "defineBoss" };
    const level = { ...scene, optionsAt: 1 };
    const local = { call: "defineScore", from: "score-kit", makes: "system" };
    const app = new GwenApp();
    /** What `app.definers` holds when the first `setup` runs. */
    const atSetup: unknown[] = [];
    // A module with the name of a default module replaces it, and runs before the listed ones.
    const replaced = defineGwenModule({
      meta: { name: "@gwenjs/core:tween" },
      definers: [],
      setup: () => void atSetup.push(app.definers),
    });
    const tween = declaring("@gwenjs/core:tween", [curve]);
    const child = declaring("brought-module", [boss]);
    const brings: object = { definers: [level] };
    const bringer = defineGwenModule({
      meta: { name: "bringer-kit" },
      modules: () => ({ child: optionalModule(async () => child, { package: "fix-child" }) }),
      setup() {},
      ...brings,
    });
    manifest(root, { dependencies: { "fix-child": "^1.0.0" } });
    writeFileIn(path.join(root, "node_modules", "fix-child"), "package.json", {
      name: "fix-child",
      version: "1.0.0",
    });
    expect(app.definers).toStrictEqual([]);

    await app.setupModules(resolveLoadedConfig({ modules: [bringer(), tween()] }), { root });

    expect(app.definers).toStrictEqual([curve, boss, level, local]);
    app.definers.length = 0;
    expect(app.definers).toHaveLength(4);

    // The list is read with the modules: the first `setup` of a new reading sees it whole, and
    // the new list takes the place of the old one.
    const late = declaring("late-kit", [level]);
    await app.setupModules(resolveLoadedConfig({ modules: [replaced(), late()] }), {
      root: emptyGame(),
    });
    expect(atSetup).toStrictEqual([[level]]);
    expect(app.definers).toStrictEqual([level]);

    expect(await accepted(undefined)).toStrictEqual([]);
    expect(await accepted([])).toStrictEqual([]);
  });

  it("refuses a wrong list or entry", async () => {
    await expectOneIssue([
      [{ 0: actor }, ""],
      ["defineEnemy", ""],
      [null, ""],
      [["defineEnemy"], ".0"],
      [[null], ".0"],
      [[[]], ".0"],
      [[actor, 4], ".1"],
    ]);
  });

  it("refuses a wrong call or from", async () => {
    await expectOneIssue([
      [[without("call")], ".0.call"],
      [[{ ...actor, call: "" }], ".0.call"],
      [[{ ...actor, call: 4 }], ".0.call"],
      [[without("from")], ".0.from"],
      [[{ ...actor, from: "" }], ".0.from"],
      [[{ ...actor, from: 4 }], ".0.from"],
    ]);
  });

  it("refuses a from of GWEN only", async () => {
    for (const from of [
      "@gwenjs/camera-core",
      "@gwenjs/core",
      "@gwenjs/core/scene",
      "@gwenjs/kit",
      "@gwenjs/renderer-core",
      "@gwenjs/schema",
      "#gwen",
      "#gwen/scene",
    ]) {
      const issue = {
        path: "first-kit.definers.0.from",
        expected: "a function of the package of the module, never one of GWEN",
        received: expect.stringContaining(from),
        owner: "first-kit",
      };
      const issues = await refused([{ ...actor, from }]);
      expect({ from, issues }).toEqual({ from, issues: [issue] });
    }

    // A whole name is compared: these are not packages of GWEN.
    const others = ["@gwenjs/platformer-2d", "@gwenjs/core-extras", "./src/kit", "#gwen-kit"].map(
      (from) => ({ ...actor, from }),
    );
    expect(await accepted(others)).toStrictEqual(others);
  });

  it("refuses an unknown makes", async () => {
    for (const entry of [
      without("makes"),
      { ...actor, makes: "level" },
      { ...actor, makes: "toString" },
      { ...actor, makes: 4 },
    ]) {
      const issues = await refused([entry]);
      expect(issues.map((issue) => issue.path)).toStrictEqual(["first-kit.definers.0.makes"]);
      for (const kind of KINDS) expect(issues[0]?.expected).toContain(`"${kind}"`);
    }
    const entries = KINDS.map((makes) => ({ call: `define-${makes}`, from: "tint-kit", makes }));
    expect(await accepted(entries)).toStrictEqual(entries);
  });

  it("refuses a takesName other than true", async () => {
    await expectOneIssue(
      [false, "yes", 1, null].map(
        (takesName) => [[{ ...actor, takesName }], ".0.takesName"] as const,
      ),
    );
    const named = { ...actor, takesName: true };
    expect(await accepted([named])).toStrictEqual([named]);
  });

  it("takes optionsAt from 0", async () => {
    const first = { ...scene, optionsAt: 0 };
    expect(await accepted([first])).toStrictEqual([first]);
    await expectOneIssue(
      [-1, 1.5, Number.NaN, "1"].map(
        (optionsAt) => [[{ ...scene, optionsAt }], ".0.optionsAt"] as const,
      ),
    );
  });

  it("refuses optionsAt outside a scene", async () => {
    for (const makes of KINDS.filter((kind) => kind !== "scene")) {
      const issues = await refused([{ ...actor, makes, optionsAt: 0 }]);
      expect(issues.map((issue) => issue.path)).toStrictEqual(["first-kit.definers.0.optionsAt"]);
      expect(issues[0]?.expected).toContain('for "scene" only');
    }
  });

  it("refuses a repeated call and from", async () => {
    const again = { ...actor, makes: "system" };
    for (const [declared, at] of [
      [[[actor, again]], "first-kit.definers.1.call"],
      [[[actor], [scene, again]], "second-kit.definers.1.call"],
    ] as const) {
      const issues = await refused(...declared);
      expect(issues.map((issue) => issue.path)).toStrictEqual([at]);
      expect(`${issues[0]?.expected} ${issues[0]?.received}`).toContain('"first-kit"');
    }

    // Another `from`, another `call` of the same package, and two pairs that join to one text.
    const others = [
      actor,
      scene,
      { ...actor, from: "other-kit" },
      { call: "ab", from: "c", makes: "zone" },
      { call: "a", from: "bc", makes: "zone" },
    ];
    expect(await accepted(others)).toStrictEqual(others);
  });
});
