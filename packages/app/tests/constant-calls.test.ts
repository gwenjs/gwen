/**
 * @file `constantCalls` of a module: read with no `setup`, checked for shape, and listed by
 * `GwenApp.constantCalls`.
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

/** A module that declares `constantCalls`, which may be any value, as plain JavaScript gives. */
function declaring(name: string, constantCalls: unknown, setups: string[] = []) {
  const extra: object = { constantCalls };
  return defineGwenModule({ meta: { name }, setup: () => void setups.push(name), ...extra });
}

function rule(name: string) {
  return { name, call: "defineLevel", from: "tint-kit", argument: 0 };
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

describe("constant calls", () => {
  it("lists module constant calls", async () => {
    const root = emptyGame();
    writeFileIn(
      path.join(root, "src", "modules"),
      "score.ts",
      'export default { meta: {}, setup() {}, constantCalls: [{ name: "local:score", call: "defineScore", from: "score-kit", argument: 2 }] };',
    );
    const check = (): void => {};
    const listed = { ...rule("listed:level"), check };
    const brought = { ...rule("brought:level"), argument: 1 };
    // A module with the name of a default module replaces it, and runs before the listed ones.
    const replaced = declaring("@gwenjs/core:tween", [rule("tween:curve")]);
    const child = declaring("brought-module", [brought]);
    const bringer = defineGwenModule({
      meta: { name: "bringer-kit" },
      constantCalls: [listed],
      modules: () => ({ child: optionalModule(async () => child, { package: "fix-child" }) }),
      setup() {},
    });
    manifest(root, { dependencies: { "fix-child": "^1.0.0" } });
    writeFileIn(path.join(root, "node_modules", "fix-child"), "package.json", {
      name: "fix-child",
      version: "1.0.0",
    });
    const app = new GwenApp();
    expect(app.constantCalls).toStrictEqual([]);

    await app.setupModules(resolveLoadedConfig({ modules: [bringer(), replaced()] }), { root });

    expect(app.constantCalls).toStrictEqual([
      rule("tween:curve"),
      brought,
      listed,
      { name: "local:score", call: "defineScore", from: "score-kit", argument: 2 },
    ]);
    app.constantCalls.length = 0;
    expect(app.constantCalls).toHaveLength(4);

    const none = await read([declaring("silent-kit", undefined)], emptyGame());
    expect(none.error).toBeUndefined();
    expect(none.app.constantCalls).toStrictEqual([]);
  });

  it("refuses a wrong constant call", async () => {
    const root = emptyGame();
    const valid = rule("tint:level");
    const without = (field: keyof typeof valid): object => {
      const entry: Partial<typeof valid> = { ...valid };
      delete entry[field];
      return entry;
    };
    /** Each value of `constantCalls` with one fault, and the path of the fault after the field. */
    const wrong: readonly (readonly [unknown, string])[] = [
      [{ 0: valid }, ""],
      ["tint:level", ""],
      [null, ""],
      [["tint:level"], ".0"],
      [[null], ".0"],
      [[[]], ".0"],
      [[without("name")], ".0.name"],
      [[{ ...valid, name: "level" }], ".0.name"],
      [[{ ...valid, name: "Tint:level" }], ".0.name"],
      [[{ ...valid, name: "gwen:level" }], ".0.name"],
      [[{ ...valid, name: 4 }], ".0.name"],
      [[without("call")], ".0.call"],
      [[{ ...valid, call: "" }], ".0.call"],
      [[{ ...valid, call: 4 }], ".0.call"],
      [[without("from")], ".0.from"],
      [[{ ...valid, from: "" }], ".0.from"],
      [[{ ...valid, from: 4 }], ".0.from"],
      [[without("argument")], ".0.argument"],
      [[{ ...valid, argument: -1 }], ".0.argument"],
      [[{ ...valid, argument: 1.5 }], ".0.argument"],
      [[{ ...valid, argument: Number.NaN }], ".0.argument"],
      [[{ ...valid, argument: "0" }], ".0.argument"],
      [[{ ...valid, check: "h > 0" }], ".0.check"],
      [[{ ...valid, check: null }], ".0.check"],
      [[valid, { ...valid, call: "defineMap" }], ".1.name"],
    ];
    const setups: string[] = [];
    const first = declaring("first-kit", undefined, setups);

    for (const [constantCalls, at] of wrong) {
      const modules = [first, declaring("wrong-kit", constantCalls, setups)];
      const { app, config, error } = await read(modules, root);
      const issue = {
        path: `wrong-kit.constantCalls${at}`,
        expected: expect.any(String),
        received: expect.any(String),
        owner: "wrong-kit",
      };
      expect({ at, value: constantCalls, error }).toEqual({
        at,
        value: constantCalls,
        error: expect.any(GwenAppConfigError),
      });
      expect(error).toMatchObject({ code: "APP:CONFIG_INVALID", issues: [issue] });
      expect((await app.inspect(config, { root })).issues).toEqual([issue]);
    }

    // Across two modules the second one is refused, and the text names the first.
    const two = [
      declaring("first-kit", [valid], setups),
      declaring("second-kit", [{ ...valid, call: "defineMap" }], setups),
    ];
    const { app, config, error } = await read(two, root);
    const issues: readonly GwenConfigIssue[] = (await app.inspect(config, { root })).issues;
    expect(error).toMatchObject({
      code: "APP:CONFIG_INVALID",
      issues,
      message: expect.stringContaining('"first-kit"'),
    });
    expect(issues.map(({ path: at, owner }) => [at, owner])).toStrictEqual([
      ["second-kit.constantCalls.0.name", "second-kit"],
    ]);
    expect(`${issues[0]?.expected} ${issues[0]?.received}`).toContain('"first-kit"');
    expect(setups).toStrictEqual([]);
  });
});
