/**
 * The types of `castShape`, proven by the TypeScript compiler: each snippet is compiled against
 * the physics2d sources, and the test asserts its diagnostic codes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const functions = 'import { castShape, usePhysics2D } from "../../src/index.js";';
const types = 'import type { CastShapeOpts, QueryShape } from "../../src/index.js";';
const at = "{ x: 0, y: 0 }";
const ball = '{ type: "sphere", radius: 1 } as const';
const base = `origin: ${at}, direction: ${at}`;

const snippets = {
  accepted: [
    [functions],
    [types],
    ['import type { RaycastResult } from "../../src/index.js";'],
    ['export const box: QueryShape = { type: "box", w: 1, h: 2 };'],
    ['export const sphere: QueryShape = { type: "sphere", radius: 1 };'],
    ['export const capsule: QueryShape = { type: "capsule", radius: 1, height: 4 };'],
    [`export const query: CastShapeOpts = { shape: ${ball}, ${base}, angle: 1, maxDist: 2 };`],
    ['export const more: Pick<CastShapeOpts, "groups" | "ignore"> = { groups: ["wall", 2] };'],
    ["export const out: RaycastResult = castShape(usePhysics2D(), query);"],
    ["export const same: RaycastResult = castShape(usePhysics2D(), query, out);"],
  ],
  // 2322: not assignable. 2353: unknown property. 2345: a bad argument.
  refused: [
    [functions],
    [types],
    [`castShape(usePhysics2D(), { shape: ${ball}, ${base}, solid: true });`, 2353],
    [`castShape(usePhysics2D(), { ${base} });`, 2345],
    ['export const kind: QueryShape = { type: "ball", radius: 1 };', 2322],
    ['export const sizes: QueryShape = { type: "sphere", radius: 1, w: 1 };', 2353],
    [`castShape(usePhysics2D(), { shape: ${ball}, ${base}, angle: () => 0 });`, 2322],
  ],
} satisfies Parameters<typeof compileSnippets>[2];

describe("physics2d shape query types, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for both snippets; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "shape-cast-", snippets);
  }, 60_000);

  it("shape cast types hold", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});
