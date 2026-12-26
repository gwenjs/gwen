/**
 * `group` on the 2D colliders, proven by the TypeScript compiler: each snippet is
 * compiled against the physics2d sources, and the test asserts its diagnostic codes.
 */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const imports =
  'import { defineCollisions, useBoxCollider, useCapsuleCollider, useSphereCollider } from "../../src/index.js";';
const table = 'const Groups = defineCollisions({ player: ["ground"], ground: [] });';

const snippets = {
  accepted: [
    [imports],
    ['import type { PhysicsGroup } from "../../src/index.js";'],
    ['import type { BoxColliderOptions } from "@gwenjs/physics-core";'],
    [table],
    ["export const player: PhysicsGroup = Groups.player;"],
    ["useBoxCollider({ w: 1, h: 1, group: player });"],
    ["useSphereCollider({ radius: 1, group: Groups.ground });"],
    ["useCapsuleCollider({ radius: 1, height: 2, group: Groups.ground });"],
    // Valid before `group`, and still valid beside it.
    ['declare const options: BoxColliderOptions<"2d">;'],
    ["useBoxCollider({ ...options, mask: 4 });"],
    ['export interface Crate extends BoxColliderOptions<"2d"> { readonly hp: number }'],
    ["useBoxCollider({ w: 1, h: 1, group: Groups.player, layer: 1, mask: 1 });"],
  ],
  // 2551: no such property, a near one exists. 2322: a wrong type. 2561: an unknown option, near.
  refused: [
    [imports],
    [table],
    ["useBoxCollider({ w: 1, h: 1, group: Groups.plyer });", 2551],
    ['useSphereCollider({ radius: 1, group: "player" });', 2322],
    ['useCapsuleCollider({ radius: 1, height: 2, group: "player" });', 2322],
    ["useBoxCollider({ w: 1, h: 1, grup: Groups.player });", 2561],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

/** Every other 2D collider that takes a group: what comes before the group, and what after. */
const calls = [
  ["physics.addBoxCollider(id, 1, 1, { group: ", " });"],
  ["physics.addBallCollider(id, 1, { group: ", " });"],
  ["physics.loadTilemapPhysicsChunk(chunk, 0, 0, { group: ", " });"],
  ["physics.patchTilemapPhysicsChunk(chunk, 0, 0, { debugNaive: false, group: ", " });"],
  ["createTilemapChunkOrchestrator(physics, { source, group: ", " });"],
  ['({ shape: "box", group: ', " }) satisfies PhysicsColliderDef;"],
  ["usePolygonCollider({ points, group: ", " });"],
  ["usePolylineCollider({ points, group: ", " });"],
] as const;
const declarations = [
  'import { defineCollisions, usePolygonCollider, usePolylineCollider } from "../../src/index.js";',
  'import type { Physics2DAPI, PhysicsColliderDef } from "../../src/index.js";',
  'import { createTilemapChunkOrchestrator } from "../../src/helpers/orchestration.js";',
  table,
  "declare const physics: Physics2DAPI;",
  'declare const id: Parameters<Physics2DAPI["addBallCollider"]>[0];',
  'declare const chunk: Parameters<Physics2DAPI["loadTilemapPhysicsChunk"]>[0];',
  'declare const source: Parameters<typeof createTilemapChunkOrchestrator>[1]["source"];',
  "declare const points: readonly { x: number; y: number }[];",
].map((source): [source: string, code?: number] => [source]);

const others = {
  accepted: [
    ...declarations,
    ...calls.map(([open, close]): [string] => [`${open}Groups.ground${close}`]),
  ],
  // 2322: a wrong type. 2551: no such property, a near one exists.
  refused: [
    ...declarations,
    ...calls.flatMap(([open, close]): [string, number][] => [
      [`${open}"ground"${close}`, 2322],
      [`${open}Groups.grund${close}`, 2551],
    ]),
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D collision group types, compiled against the physics2d sources", () => {
  it("2d type error", () => {
    const { reported, expected } = compileSnippets(packageDir, "__collision-group-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);

  it("2d type error on service and tilemap", () => {
    const { reported, expected } = compileSnippets(packageDir, "__collision-group-other-", others);
    expect(reported).toEqual(expected);
  }, 60_000);
});
