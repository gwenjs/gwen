/** The `groups` and `ignore` options of the six 3D queries, compiled against the sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const imports = [
  'import { defineCollisions, useOverlap, usePhysics3D, useRaycast, useShapeCast } from "../../src/index.js";',
  'import type { EntityId } from "@gwenjs/schema";',
  "declare const self: EntityId;",
  "declare const at: { x: number; y: number; z: number };",
  "declare const turn: { x: number; y: number; z: number; w: number };",
  'const shape = { type: "sphere", radius: 1 } as const;',
  "const physics = usePhysics3D();",
  "const Groups = defineCollisions({ enemy: [], ground: [] });",
];

/** Each of the six calls, with `filter` in its options. */
const six: ((filter: string) => string)[] = [
  (filter) => `physics.castRay(at, at, 1, { ${filter} });`,
  (filter) => `physics.castShape(at, turn, at, shape, 1, { ${filter} });`,
  (filter) => `physics.overlapShape(at, turn, shape, { ${filter} });`,
  (filter) => `useRaycast({ direction: at, ${filter} });`,
  (filter) => `useShapeCast({ shape, direction: at, ${filter} });`,
  (filter) => `useOverlap({ shape, origin: () => at, ${filter} });`,
];

const accepted = [
  "groups: Groups.enemy, ignore: self",
  "groups: Groups.ground",
  "groups: [Groups.ground, Groups.enemy]",
  "groups: undefined, ignore: undefined",
];

/** 2322: a wrong value. */
const rejected = ["groups: true", "ignore: true"];

/** Each call and the codes it must report. */
const calls: [call: string, codes: number[]][] = six.flatMap((call) => [
  ...accepted.map((filter): [string, number[]] => [call(filter), []]),
  ...rejected.map((filter): [string, number[]] => [call(filter), [2322]]),
]);

/** Compiles `calls` after `imports` and reports each diagnostic against its line. */
function check() {
  const file = `${dir}/tests/types/__query-filters.ts`;
  const text = [...imports, ...calls.map(([call]) => call)].join("\n");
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
  const expected = calls.flatMap(([, codes], i) => codes.map((code) => [i + imports.length, code]));
  expect(found).toEqual(expected);
}

describe("3D query filter options", () => {
  it("the six queries type groups and ignore", () => check(), 60_000);
});
