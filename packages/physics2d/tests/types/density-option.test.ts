/**
 * `density` is an option of the five 2D collider composables and a field of the 2D and 3D bags,
 * proven by the TypeScript compiler: each snippet is compiled against the physics2d sources.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const names =
  'import { useBoxCollider, useCapsuleCollider, usePolygonCollider, usePolylineCollider, useSphereCollider } from "../../src/index.js";';
const bags =
  'import type { BoxColliderOptions, CapsuleColliderOptions, SphereColliderOptions } from "@gwenjs/physics-core";';
const list = "const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] as const;";

const snippets = {
  accepted: [
    [names],
    [list],
    ["useBoxCollider({ w: 1, h: 1, sensor: true, density: 2 });"],
    ["useSphereCollider({ radius: 1, sensor: true, density: 2 });"],
    ["useCapsuleCollider({ radius: 1, height: 2, density: 2 });"],
    ["usePolygonCollider({ points, density: 2 });"],
    ["usePolylineCollider({ points, density: 2 });"],
  ],
  bagsAccepted: [
    [bags],
    ['export const box: BoxColliderOptions<"3d"> = { w: 1, h: 1, density: 2 };'],
    ['export const ball: SphereColliderOptions<"3d"> = { radius: 1, density: 2 };'],
    ['export const rod: CapsuleColliderOptions<"3d"> = { radius: 1, height: 2, density: 2 };'],
    ['export const flat: BoxColliderOptions<"2d"> = { w: 1, h: 1, density: 2 };'],
  ],
  // 2322: a wrong type.
  bagsRefused: [
    [bags],
    ['export const box: BoxColliderOptions<"3d"> = { w: 1, h: 1, density: "2" };', 2322],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D density option, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__density-", snippets);
  }, 60_000);

  it("density is a field of the 2D and 3D bags", () => {
    const keys = ["accepted", "bagsAccepted", "bagsRefused"] as const;
    expect(keys.map((key) => compiled?.reported[key])).toEqual(
      keys.map((key) => compiled?.expected[key]),
    );
  });
});
