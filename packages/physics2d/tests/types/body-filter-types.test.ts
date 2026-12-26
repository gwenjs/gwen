/**
 * A 2D body has no `layer` and no `mask`, proven by the TypeScript compiler: each snippet is
 * compiled against the physics2d sources, and the test asserts its diagnostic codes.
 */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const imports =
  'import { useDynamicBody, useKinematicBody, useStaticBody } from "../../src/index.js";';

const snippets = {
  accepted: [
    [imports],
    ['import type { StaticBodyOptions } from "../../src/index.js";'],
    ["useStaticBody();"],
    ["useStaticBody({});"],
    ['declare const options: StaticBodyOptions<"2d">;'],
    ["useStaticBody(options);"],
    ["useDynamicBody({ mass: 1 });"],
    ["useKinematicBody({ fixedRotation: true });"],
  ],
  // 2322: a wrong type. 2353: an unknown property. 2561: the same, with a near name (`mass`).
  refused: [
    [imports],
    ["useStaticBody({ layer: 1 });", 2322],
    ["useStaticBody({ mask: 1 });", 2322],
    ["useDynamicBody({ layer: 1 });", 2353],
    ["useDynamicBody({ mask: 1 });", 2561],
    ["useKinematicBody({ layer: 1 });", 2353],
    ["useKinematicBody({ mask: 1 });", 2353],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D body filter types, compiled against the physics2d sources", () => {
  it("2d body filter is a type error", () => {
    const { reported, expected } = compileSnippets(packageDir, "__body-filter-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);
});
