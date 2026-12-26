/** `groups` of the 2D queries takes a group, compiled against the physics2d sources. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { castRay, castShape, defineCollisions, useOverlap, useRaycast, useShapeCast } from "../../src/index.js";',
  'import type { Physics2DAPI, PhysicsGroup } from "../../src/index.js";',
  "const Groups = defineCollisions({ enemy: [], ground: [] });",
  "declare const listed: readonly PhysicsGroup[];",
  "declare const physics: Physics2DAPI;",
  "declare const at: { x: number; y: number };",
  'const shape = { type: "sphere", radius: 1 } as const;',
].map((source): [source: string, code?: number] => [source]);

/** The casts and the overlap, with `filter` in their options. */
const swept: ((filter: string) => string)[] = [
  (filter) => `castRay(physics, { origin: at, direction: at, ${filter} });`,
  (filter) => `castShape(physics, { shape, origin: at, direction: at, ${filter} });`,
  (filter) => `useRaycast({ direction: at, ${filter} });`,
  (filter) => `useShapeCast({ shape, direction: at, ${filter} });`,
  (filter) => `useOverlap({ shape, origin: () => at, ${filter} });`,
];

/** The point queries of the service. */
const points: ((filter: string) => string)[] = [
  (filter) => `physics.queryRadius(0, 0, 1, { ${filter} });`,
  (filter) => `physics.queryRect(0, 0, 1, 1, { ${filter} });`,
  (filter) => `physics.pointQuery(0, 0, { ${filter} });`,
];

const accepted = [
  "groups: Groups.enemy",
  "groups: [Groups.enemy, Groups.ground]",
  "groups: listed",
  "groups: undefined",
];

/** 2551: no such property, a near one exists. 2322: a wrong type. */
const snippets = {
  accepted: [
    ...head,
    ...[...swept, ...points].flatMap((call) => accepted.map((filter): [string] => [call(filter)])),
  ],
  refused: [
    ...head,
    ...[...swept, ...points].flatMap((call): [string, number][] => [
      [call("groups: Groups.enmy"), 2551],
      [call("groups: true"), 2322],
    ]),
  ],
} satisfies Record<string, [source: string, code?: number][]>;

/** A name, a number, and each of them in a list. One wrong item per list: one code per line. */
const notGroups = [
  'groups: "wall"',
  "groups: 4",
  'groups: ["wall"]',
  'groups: [Groups.enemy, "wall"]',
  "groups: [Groups.enemy, 4]",
];

describe("2D query group types, compiled against the physics2d sources", () => {
  it("2d query group types", () => {
    const { reported, expected } = compileSnippets(packageDir, "__query-group-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);

  it("2d query groups refuse a name, a number and a mixed list", () => {
    const { reported, expected } = compileSnippets(packageDir, "__query-not-groups-", {
      notGroups: [
        ...head,
        ...[...swept, ...points].flatMap((call) =>
          notGroups.map((filter): [string, number] => [call(filter), 2322]),
        ),
      ],
    });
    expect(reported).toEqual(expected);
  }, 60_000);

  it("2d query layer and mask types", () => {
    const { reported, expected } = compileSnippets(packageDir, "__query-layer-mask-", {
      layerAndMask: [
        ...head,
        ...[...swept, ...points].flatMap((call): [string, number][] => [
          [call("layer: 1"), 2353],
          [call('mask: "wall"'), 2353],
        ]),
      ],
    });
    expect(reported).toEqual(expected);
  }, 60_000);
});
