/**
 * The options and the handles of `usePolygonCollider` and `usePolylineCollider`, proven by the
 * TypeScript compiler: each snippet is compiled against the physics2d sources, and the test
 * asserts its diagnostic codes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const all =
  "offsetX: 1, offsetY: 1, sensor: true, friction: 1, restitution: 1, oneWay: true, layer: 1, mask: 1";
const names = 'import { usePolygonCollider, usePolylineCollider } from "../../src/index.js";';
const groups = 'import { defineCollisions } from "../../src/index.js";';
const table = 'const Groups = defineCollisions({ player: ["ground"], ground: [] });';
const list = "const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] as const;";

const snippets = {
  accepted: [
    [names],
    ['import type { PolygonColliderHandle, PolygonColliderOptions } from "../../src/index.js";'],
    ['import type { PolylineColliderHandle, PolylineColliderOptions } from "../../src/index.js";'],
    ['import type { SphereColliderOptions } from "@gwenjs/physics-core";'],
    [list],
    [`const polygon: PolygonColliderHandle = usePolygonCollider({ points, ${all} });`],
    [`const polyline: PolylineColliderHandle = usePolylineCollider({ points, ${all} });`],
    [groups],
    [table],
    ["usePolygonCollider({ points, group: Groups.player });"],
    ["usePolylineCollider({ points, group: Groups.ground });"],
    ["export const ids: number[] = [polygon.colliderId, polyline.colliderId];"],
    ["export const flags: boolean[] = [polygon.isSensor, polyline.isSensor];"],
    // The options of the 2D sphere, the radius replaced by the points.
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    ['type Shared = Exclude<keyof SphereColliderOptions<"2d">, "radius"> | "points";'],
    ["export const closed: Same<keyof PolygonColliderOptions, Shared> = true;"],
    ["export const open: Same<keyof PolylineColliderOptions, Shared> = true;"],
  ],
  // 2353: an object literal has a property the type does not. 2561: the same, with a near name.
  // 2345: the argument lacks a required property.
  refused: [
    [names],
    [list],
    ["usePolygonCollider({ points, radius: 1 });", 2353],
    ["usePolygonCollider({ points, isSensor: true });", 2561],
    ['usePolygonCollider({ points, material: "ice" });', 2353],
    ["usePolygonCollider({ sensor: true });", 2345],
    ["usePolylineCollider({ points, radius: 1 });", 2353],
    ["usePolylineCollider({ points, isSensor: true });", 2561],
    ['usePolylineCollider({ points, material: "ice" });', 2353],
    ["usePolylineCollider({ sensor: true });", 2345],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D point collider options, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__point-shape-", snippets);
  }, 60_000);

  it("the point collider options take a group", () => {
    expect([compiled?.reported.accepted, compiled?.reported.refused]).toEqual([
      compiled?.expected.accepted,
      compiled?.expected.refused,
    ]);
  });
});
