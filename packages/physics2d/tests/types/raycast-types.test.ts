/**
 * The types of `castRay` and `useRaycast`, proven by the TypeScript compiler: each snippet is
 * compiled against the physics2d sources, and the test asserts its diagnostic codes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const functions = 'import { castRay, defineCollisions, usePhysics2D } from "../../src/index.js";';
const groups = "const Groups = defineCollisions({ wall: [] });";
const entityId = 'import type { EntityId } from "@gwenjs/schema";';
const at = "{ x: 0, y: 0 }";
const ray = `const ray = castRay(usePhysics2D(), { origin: ${at}, direction: ${at} });`;

const snippets = {
  accepted: [
    [functions],
    [entityId],
    ['import type { CastRayOpts, RaycastResult } from "../../src/index.js";'],
    [ray],
    [groups],
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    ["export const entity: Same<typeof ray.entity, EntityId | undefined> = true;"],
    ["export const collider: Same<typeof ray.colliderId, number | undefined> = true;"],
    ['export const selectors: CastRayOpts["groups"][] = [Groups.wall, [Groups.wall]];'],
    [`export const query: CastRayOpts = { origin: ${at}, direction: ${at}, solid: false };`],
    ["export const out: RaycastResult = castRay(usePhysics2D(), query, ray);"],
  ],
  // 2322: not assignable. 2353: unknown property. 2345: a bad argument.
  refused: [
    [functions],
    [entityId],
    [ray],
    ["export const entity: EntityId = ray.entity;", 2322],
    ["export const collider: number = ray.colliderId;", 2322],
    [`castRay(usePhysics2D(), { origin: ${at}, direction: ${at}, groups: { mask: 1 } });`, 2353],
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

const functions2 = 'import { useRaycast } from "../../src/index.js";';
const handle = "const ray = useRaycast({ direction: { x: 1, y: 0 } });";

const handleSnippets = {
  accepted: [
    [functions2],
    [entityId],
    ['import type { RaycastHandle, RaycastOpts, UseRaycastHandle } from "../../src/index.js";'],
    [handle],
    ["export const held: UseRaycastHandle & RaycastHandle = ray;"],
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    ["export const entity: Same<typeof ray.entity, EntityId | undefined> = true;"],
    [`export const options: RaycastOpts = { origin: () => (${at}), direction: ${at} };`],
    ["ray.dispose();"],
  ],
  // 2540: read-only. 2339: no such property. 2353: a vector is no `origin` function.
  refused: [
    [functions2],
    [handle],
    ["ray.hit = true;", 2540],
    ["ray.entity = undefined;", 2540],
    ["ray.colliderId = 1;", 2540],
    ["ray.distance = 1;", 2540],
    [`ray.normal = ${at};`, 2540],
    [`ray.point = ${at};`, 2540],
    ["ray.normal.x = 1;", 2540],
    ["ray.point.x = 1;", 2540],
    ["export const id = ray._id;", 2339],
    [`useRaycast({ direction: ${at}, origin: ${at} });`, 2353],
  ],
} satisfies Parameters<typeof compileSnippets>[2];

describe("physics2d ray handle types, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  beforeAll(() => {
    compiled = compileSnippets(packageDir, "raycast-handle-", handleSnippets);
  }, 60_000);

  it("ray handle types hold", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});
