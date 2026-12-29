// gwen:features — a `call` rule that compares one argument with a value: `defineAsset("image", url)`.
import { describe, expect, it } from "vitest";
import { declaredUses } from "../../src/features/declared.js";
import type { DeclaredRule } from "../../src/features/names.js";
import { parseModule } from "../../src/pipeline/parse.js";

const ASSETS = `import { defineAsset } from "@gwenjs/assets";\n`;

function ruleOf(
  value: string | number | boolean,
  argument = 0,
  more: { readonly feature?: string; readonly what?: string } = {},
): DeclaredRule {
  const { feature = "assetImage", ...rest } = more;
  return {
    feature,
    module: "@gwenjs/assets",
    packages: [],
    rule: { call: "defineAsset", from: "@gwenjs/assets", argument, value, ...rest },
  };
}

const usesOf = (code: string, rules: readonly DeclaredRule[]) =>
  declaredUses(parseModule("src/x.ts", code).program, rules);
/** One entry per use: its doubt. `[false]` is a sure use, `[true]` a doubt, `[]` no use. */
const doubtsOf = (code: string, rules: readonly DeclaredRule[] = [ruleOf("image")]) =>
  usesOf(code, rules).map((use) => use.doubt);
const foundOf = (code: string, rules: readonly DeclaredRule[]) =>
  usesOf(code, rules).map(({ feature, what, doubt }) => ({ feature, what, doubt }));

describe("gwen:features — a rule on one argument", () => {
  it("what names call and value, two rules split one call", () => {
    const rules = [ruleOf("image"), ruleOf("audio", 0, { feature: "assetAudio" })];
    expect(foundOf(`${ASSETS}defineAsset("image", url);`, rules)).toStrictEqual([
      { feature: "assetImage", what: '`defineAsset("image")` of @gwenjs/assets', doubt: false },
    ]);
    expect(foundOf(`${ASSETS}defineAsset("audio", url);`, rules)).toStrictEqual([
      { feature: "assetAudio", what: '`defineAsset("audio")` of @gwenjs/assets', doubt: false },
    ]);
    expect(foundOf(`${ASSETS}defineAsset(url, "image");`, [ruleOf("image", 1)])).toStrictEqual([
      { feature: "assetImage", what: '`defineAsset(_, "image")` of @gwenjs/assets', doubt: false },
    ]);
    const named = [ruleOf("image", 0, { what: "an image asset" })];
    expect(foundOf(`${ASSETS}defineAsset("image", url);`, named)).toStrictEqual([
      { feature: "assetImage", what: "an image asset (@gwenjs/assets)", doubt: false },
    ]);
  });

  it("a readable argument is compared, else a doubt", () => {
    const read = (value: string | number | boolean, args: string, argument = 0) => [
      args,
      doubtsOf(`${ASSETS}defineAsset(${args});`, [ruleOf(value, argument)]),
    ];
    const sure: [string | number | boolean, string][] = [
      ["image", `"image", url`],
      ["image", `("image"), url`],
      ["image", `"image" as const, url`],
      ["image", `"image" satisfies string, url`],
      ["image", `"image"!, url`],
      ["image", "`image`, url"],
      ["image", `"image", ...rest`],
      [2, "2"],
      [2, "1 + 1"],
      [-1, "-1"],
      [true, "true"],
      [false, "false"],
    ];
    for (const [value, args] of sure) expect(read(value, args)).toEqual([args, [false]]);
    const other: [string | number | boolean, string][] = [
      ["image", `"audio", url`],
      ["image", `"audio", ...rest`],
      ["image", ""],
      [2, "3"],
      [2, `"2"`],
      ["2", "2"],
      [true, "false"],
      [true, `"true"`],
    ];
    for (const [value, args] of other) expect(read(value, args)).toEqual([args, []]);
    expect(read("image", `"image"`, 1)).toEqual([`"image"`, []]);
    const unread: [string | number | boolean, string][] = [
      ["image", "kind, url"],
      ["image", `big ? "image" : "audio"`],
      ["image", "`${kind}`"],
      ["image", `"im" + "age"`],
      [true, "!0"],
      ["image", `{ kind: "image" }`],
      ["image", "null"],
      ["image", "...args"],
    ];
    for (const [value, args] of unread) expect(read(value, args)).toEqual([args, [true]]);
    expect(read("image", `...head, "image"`, 1)).toEqual([`...head, "image"`, [true]]);
    expect(doubtsOf(`${ASSETS}export const all = [defineAsset];`)).toEqual([true]);
  });

  it("alias and namespace follow an argument rule", () => {
    const alias = `import { defineAsset as asset } from "@gwenjs/assets";\n`;
    expect(doubtsOf(`${alias}asset("image", url);`)).toEqual([false]);
    expect(doubtsOf(`${alias}asset("audio", url);`)).toEqual([]);
    const space = `import * as assets from "@gwenjs/assets";\n`;
    expect(doubtsOf(`${space}assets.defineAsset("image", url);`)).toEqual([false]);
    expect(doubtsOf(`${space}assets.defineAsset("audio", url);`)).toEqual([]);
  });

  it("an argument rule reads only its package", () => {
    expect(doubtsOf(`${ASSETS}defineAsset("image", url);`)).toEqual([false]);
    const foreign = `import { defineAsset } from "@acme/assets";\n`;
    expect(doubtsOf(`${foreign}defineAsset("image", url);`)).toEqual([]);
    expect(doubtsOf(`const kit = { defineAsset: "image" };\nloader.defineAsset("image");`)).toEqual(
      [],
    );
  });
});
