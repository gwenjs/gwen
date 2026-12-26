/** `layers` in the 2D plugin and module options, compiled against the physics2d sources. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const imports: [source: string][] = [
  ['import { Physics2DPlugin } from "../../src/index.js";'],
  ['import physics2d from "../../src/module.js";'],
];

const snippets = {
  accepted: [
    ...imports,
    ["Physics2DPlugin({ maxEntities: 4 });"],
    ["physics2d({ maxEntities: 4 });"],
  ],
  // 2353: an unknown property.
  refused: [
    ...imports,
    ["Physics2DPlugin({ layers: { a: 0 } });", 2353],
    ["physics2d({ layers: { a: 0 } });", 2353],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D plugin and module option types", () => {
  it("layers is not a 2D option", () => {
    const { reported, expected } = compileSnippets(packageDir, "__config-layers-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);
});
