/** `setGroup` on the 2D handles, proven by the TypeScript compiler on the physics2d sources. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const declarations = [
  'import { defineCollisions, useBoxCollider, useCapsuleCollider, usePolygonCollider, usePolylineCollider, useSphereCollider } from "../../src/index.js";',
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "declare const points: readonly { x: number; y: number }[];",
].map((source): [source: string, code?: number] => [source]);

/** Each composable that returns the handle of one collider. */
const handles = [
  "useBoxCollider({ w: 1, h: 1 })",
  "useSphereCollider({ radius: 1 })",
  "useCapsuleCollider({ radius: 1, height: 2 })",
  "usePolygonCollider({ points })",
  "usePolylineCollider({ points })",
];

const snippets = {
  accepted: [...declarations, ...handles.map((h): [string] => [`${h}.setGroup(Groups.ground);`])],
  // 2345: a wrong argument. 2551: no such property, a near one exists.
  refused: [
    ...declarations,
    ...handles.flatMap((h): [string, number][] => [
      [`${h}.setGroup("ground");`, 2345],
      [`${h}.setGroup(Groups.grund);`, 2551],
    ]),
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D setGroup types, compiled against the physics2d sources", () => {
  it("set types", () => {
    const { reported, expected } = compileSnippets(packageDir, "__set-group-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);
});
