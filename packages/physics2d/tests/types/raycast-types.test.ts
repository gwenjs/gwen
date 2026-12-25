/**
 * The types of `castRay` and `useRaycast`, proven by the TypeScript compiler: each snippet is
 * compiled against the physics2d sources, and the test asserts its diagnostic codes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const names =
  'import { castRay, useRaycast, usePhysics2D } from "../../src/index.js";\n' +
  'import type { EntityId } from "@gwenjs/schema";';
const ray = "const ray = useRaycast({ direction: { x: 1, y: 0 } });";
const at = "{ x: 0, y: 0 }";

const snippets = {
  accepted: [
    [names],
    [
      'import type { CastRayOpts, RaycastHandle, RaycastOpts, RaycastResult, UseRaycastHandle } from "../../src/index.js";',
    ],
    [ray],
    ["export const handle: UseRaycastHandle & RaycastHandle = ray;"],
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    ["export const entity: Same<typeof ray.entity, EntityId | undefined> = true;"],
    ["export const collider: Same<typeof ray.colliderId, number | undefined> = true;"],
    [`export const options: RaycastOpts = { origin: () => (${at}), direction: ${at} };`],
    ['export const selectors: RaycastOpts["groups"][] = [1, "wall", ["wall", 2]];'],
    [`export const query: CastRayOpts = { origin: ${at}, direction: ${at}, solid: false };`],
    ["export const out: RaycastResult = castRay(usePhysics2D(), query);"],
    ["out.normal.x = castRay(usePhysics2D(), query, out).distance;"],
  ],
  // 2540: read-only. 2322: not assignable. 2353: unknown property. 2345: a bad argument.
  refused: [
    [names],
    [ray],
    ["ray.hit = true;", 2540],
    ["ray.entity = undefined;", 2540],
    ["ray.distance = 1;", 2540],
    [`ray.normal = ${at};`, 2540],
    ["export const entity: EntityId = ray.entity;", 2322],
    ["export const collider: number = ray.colliderId;", 2322],
    [`useRaycast({ direction: ${at}, groups: { mask: 1 } });`, 2353],
    [`castRay(usePhysics2D(), { direction: ${at} });`, 2345],
  ],
} satisfies Parameters<typeof compileSnippets>[2];

describe("physics2d ray types, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for both snippets; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "raycast-", snippets);
  }, 60_000);

  it("ray types hold", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});
