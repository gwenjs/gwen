/**
 * The types of the 2D shape queries, proven by the TypeScript compiler: each snippet is compiled against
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
const table = 'import { defineCollisions } from "../../src/index.js";';
const groups = "const Groups = defineCollisions({ wall: [] });";

const snippets = {
  accepted: [
    [table],
    [groups],
    [functions],
    [types],
    ['import type { RaycastResult } from "../../src/index.js";'],
    ['export const box: QueryShape = { type: "box", w: 1, h: 2 };'],
    ['export const sphere: QueryShape = { type: "sphere", radius: 1 };'],
    ['export const capsule: QueryShape = { type: "capsule", radius: 1, height: 4 };'],
    [`export const query: CastShapeOpts = { shape: ${ball}, ${base}, angle: 1, maxDist: 2 };`],
    ['export const more: Pick<CastShapeOpts, "groups" | "ignore"> = { groups: [Groups.wall] };'],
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

const hook = 'import { useShapeCast } from "../../src/index.js";';
const handles = 'import type { ShapeCastOpts, UseShapeCastHandle } from "../../src/index.js";';
const swept = `shape: ${ball}, direction: ${at}`;

const composable = {
  accepted: [
    [table],
    [groups],
    [functions],
    [hook],
    [handles],
    ['import type { RaycastHandle } from "../../src/index.js";'],
    [`export const all: ShapeCastOpts = { ${swept}, maxDist: 2, groups: [Groups.wall] };`],
    [`export const moving: ShapeCastOpts = { ${swept}, origin: () => (${at}), angle: () => 1 };`],
    ["export const held: UseShapeCastHandle = useShapeCast(all);"],
    ["export const read: RaycastHandle = held;"],
    ["held.dispose();"],
  ],
  // 2322: not assignable. 2353: unknown property (a vector is no function). 2540: read only.
  refused: [
    [hook],
    [handles],
    [`useShapeCast({ ${swept}, origin: ${at} });`, 2353],
    [`useShapeCast({ ${swept}, angle: 1 });`, 2322],
    [`useShapeCast({ ${swept}, solid: true });`, 2353],
    [`export const held: UseShapeCastHandle = useShapeCast({ ${swept} });`],
    ["held.hit = true;", 2540],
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

describe("physics2d useShapeCast types, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  beforeAll(() => {
    compiled = compileSnippets(packageDir, "shape-cast-handle-", composable);
  }, 60_000);

  it("shape cast composable types hold", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});

const lister = 'import { useOverlap } from "../../src/index.js";';
const lists = 'import type { OverlapOpts, UseOverlapHandle } from "../../src/index.js";';
const area = `shape: ${ball}, origin: () => (${at})`;

const overlap = {
  accepted: [
    [table],
    [groups],
    [functions],
    [lister],
    [lists],
    ['import type { EntityId } from "../../../schema/src/index.js";'],
    [`export const all: OverlapOpts = { ${area}, angle: () => 1, groups: [Groups.wall] };`],
    ['export const more: Pick<OverlapOpts, "ignore" | "maxResults"> = { maxResults: 2 };'],
    ["export const held: UseOverlapHandle = useOverlap(all);"],
    ["export const count: number = held.count;"],
    ["export const ids: readonly EntityId[] = held.entities;"],
    ["held.dispose();"],
  ],
  // 2322: not assignable. 2339: no such property. 2345: a bad argument. 2353: unknown property.
  // 2540: read only.
  refused: [
    [lister],
    [lists],
    [`useOverlap({ shape: ${ball} });`, 2345],
    [`useOverlap({ shape: ${ball}, origin: ${at} });`, 2353],
    [`useOverlap({ ${area}, angle: 1 });`, 2322],
    [`useOverlap({ ${area}, direction: ${at} });`, 2353],
    [`export const held: UseOverlapHandle = useOverlap({ ${area} });`],
    ["held.entities.pop();", 2339],
    ["for (const id of held.entities) held.entities[0] = id;", 2542],
    ["held.entities = [];", 2540],
    ["held.count = 1;", 2540],
  ],
} satisfies Parameters<typeof compileSnippets>[2];

describe("physics2d useOverlap types, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  beforeAll(() => {
    compiled = compileSnippets(packageDir, "overlap-handle-", overlap);
  }, 60_000);

  it("overlap types hold", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});
