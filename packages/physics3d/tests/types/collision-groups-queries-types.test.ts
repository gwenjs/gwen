/** `groups` of the 3D queries takes a group, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { defineCollisions, useOverlap, usePhysics3D, useRaycast, useShapeCast } from "../../src/index.js";',
  'import type { PhysicsGroup } from "../../src/index.js";',
  "const Groups = defineCollisions({ enemy: [], ground: [] });",
  "declare const listed: readonly PhysicsGroup[];",
  "declare const at: { x: number; y: number; z: number };",
  "declare const turn: { x: number; y: number; z: number; w: number };",
  'const shape = { type: "sphere", radius: 1 } as const;',
  "const physics = usePhysics3D();",
];

/** Each query, with `filter` in its options. */
const queries: ((filter: string) => string)[] = [
  (filter) => `physics.castRay(at, at, 1, { ${filter} });`,
  (filter) => `physics.castShape(at, turn, at, shape, 1, { ${filter} });`,
  (filter) => `physics.overlapShape(at, turn, shape, { ${filter} });`,
  (filter) => `physics.projectPoint(at, { ${filter} });`,
  (filter) => `useRaycast({ direction: at, ${filter} });`,
  (filter) => `useShapeCast({ shape, direction: at, ${filter} });`,
  (filter) => `useOverlap({ shape, origin: () => at, ${filter} });`,
];

const accepted = [
  "groups: Groups.enemy",
  "groups: [Groups.enemy, Groups.ground]",
  "groups: listed",
  "groups: undefined",
];

/** Each call and the codes it must report. 2551: no such property. 2322: a wrong type. */
const calls: [call: string, codes: number[]][] = queries.flatMap((call) => [
  ...accepted.map((filter): [string, number[]] => [call(filter), []]),
  [call("groups: Groups.enmy"), [2551]],
]);

/** A name, a number, and each of them in a list. One wrong item per list: one code per line. */
const notGroups = [
  'groups: "wall"',
  "groups: 4",
  'groups: ["wall"]',
  'groups: [Groups.enemy, "wall"]',
  "groups: [Groups.enemy, 4]",
];

/** Compiles the head, then one line per call: what is reported, and what must be. */
function compile(calls: [call: string, codes: number[]][]) {
  const file = `${dir}/tests/types/__query-group-types.ts`;
  const text = [...head, ...calls.map(([call]) => call)].join("\n");
  const sources = createPackageProgram(dir);
  const options = sources.getCompilerOptions();
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (path) => path === file || base.fileExists(path),
    readFile: (path) => (path === file ? text : base.readFile(path)),
    getSourceFile: (path, version, onError, create) =>
      path === file
        ? ts.createSourceFile(path, text, version)
        : base.getSourceFile(path, version, onError, create),
  };
  const program = ts.createProgram([...sources.getRootFileNames(), file], options, host);
  const source = program.getSourceFile(file);
  const found = program
    .getSemanticDiagnostics(source)
    .map((d) => [source?.getLineAndCharacterOfPosition(d.start ?? 0).line, d.code]);
  const expected = calls.flatMap(([, codes], i) => codes.map((code) => [i + head.length, code]));
  return { found, expected };
}

describe("3D query group types, compiled against the physics3d sources", () => {
  it("3d query group types", () => {
    const { found, expected } = compile(calls);
    expect(found).toEqual(expected);
  }, 60_000);

  it("3d query groups refuse a name, a number and a mixed list", () => {
    const { found, expected } = compile(
      queries.flatMap((call) =>
        notGroups.map((filter): [string, number[]] => [call(filter), [2322]]),
      ),
    );
    expect(found).toEqual(expected);
  }, 60_000);

  it("3d query layer and mask types", () => {
    const { found, expected } = compile(
      queries.flatMap((call): [string, number[]][] => [
        [call("layer: 1"), [2353]],
        [call("mask: 1"), [2353]],
      ]),
    );
    expect(found).toEqual(expected);
  }, 60_000);
});
