/** The options of the 3D shapes, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const all =
  'sensor: true, oneWay: true, offsetX: 1, offsetY: 1, offsetZ: 1, friction: 1, restitution: 1, material: "ice", layer: 1, mask: 1';

/** Each call and the codes it must report. 2322: a wrong value. 2561: an unknown name, near. */
const calls: [call: string, codes: number[]][] = [
  [`useBoxCollider({ w: 1, h: 1, d: 1, ${all} });`, []],
  [`useSphereCollider({ radius: 1, ${all} });`, []],
  [`useCapsuleCollider({ radius: 1, height: 1, axis: "x", ${all} });`, []],
  ["useBoxCollider({ w: 1, h: 1, isSensor: true });", [2561]],
  ["useSphereCollider({ radius: 1, isSensor: true });", [2561]],
  ["useCapsuleCollider({ radius: 1, height: 1, isSensor: true });", [2561]],
  ['useCapsuleCollider({ radius: 1, height: 1, axis: "w" });', [2322]],
];

const roundImports = [
  'import { useBoxCollider, useCapsuleCollider, useSphereCollider } from "../../src/index.js";',
];

const hullImports = [
  'import { useCompoundCollider, useConvexCollider, usePhysics3D } from "../../src/index.js";',
  'import type { CompoundShapeSpec, UseCompoundColliderOptions3D, UseCompoundShape3D } from "../../src/index.js";',
  "declare const vertices: Float32Array;",
  "declare const spec: CompoundShapeSpec[];",
  "declare const id: Parameters<ReturnType<typeof usePhysics3D>['addCompoundCollider']>[0];",
];

const ball = 'type: "sphere", radius: 1';
const hulls: typeof calls = [
  ["useConvexCollider({ vertices, sensor: true });", []],
  [`useCompoundCollider({ shapes: [{ ${ball}, sensor: true }], layer: 1, mask: 1 });`, []],
  [`const one: UseCompoundShape3D = { ${ball}, offsetY: 1, friction: 1 };`, []],
  ["const all: UseCompoundColliderOptions3D = { shapes: [one] };", []],
  ["useCompoundCollider(all);", []],
  ["useConvexCollider({ vertices, isSensor: true });", [2322]],
  [`useCompoundCollider({ shapes: [{ ${ball}, isSensor: true }] });`, [2322]],
  ["useCompoundCollider({ shapes: spec });", [2322]],
  ["useConvexCollider({ vertices, oneWay: true });", [2353]],
  // The service keeps its own name.
  [`usePhysics3D().addCompoundCollider(id, { shapes: [{ ${ball}, isSensor: true }] });`, []],
];

/** Compiles `calls` after `imports` and reports each diagnostic against its line. */
function check(imports: string[], lines: typeof calls) {
  const file = `${dir}/tests/types/__shape-options.ts`;
  const text = [...imports, ...lines.map(([call]) => call)].join("\n");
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
  const expected = lines.flatMap(([, codes], i) => codes.map((code) => [i + imports.length, code]));
  expect(found).toEqual(expected);
}

describe("3D round shape options", () => {
  it("round shape options", () => check(roundImports, calls), 60_000);
});

describe("3D convex and compound options", () => {
  it("convex and compound options", () => check(hullImports, hulls), 60_000);
});

const meshImports = [
  'import { preloadMeshCollider, useMeshCollider, usePhysics3D } from "../../src/index.js";',
  "declare const vertices: Float32Array;",
  "declare const indices: Uint32Array;",
  "declare const bvh: ReturnType<typeof preloadMeshCollider>;",
  "declare const id: Parameters<ReturnType<typeof usePhysics3D>['addCollider']>[0];",
  // Options held in a variable: an extra name is no excess property there.
  "declare const old: { vertices: Float32Array; indices: Uint32Array; isSensor: boolean };",
  "declare const oldBaked: { friction: number; isSensor: boolean };",
];

const meshes: typeof calls = [
  ["useMeshCollider({ vertices, indices, sensor: true });", []],
  ["useMeshCollider(bvh, { sensor: true, friction: 1 });", []],
  ['useMeshCollider("./a.glb", { sensor: true, mesh: "Ground" });', []],
  ["useMeshCollider({ vertices, indices, isSensor: true });", [2769]],
  ["useMeshCollider(bvh, { isSensor: true });", [2769]],
  ['useMeshCollider("./a.glb", { isSensor: true });', [2769]],
  ["useMeshCollider(old);", [2769]],
  ["useMeshCollider(bvh, oldBaked);", [2769]],
  ['useMeshCollider("./a.glb", oldBaked);', [2769]],
  ["useMeshCollider({ vertices, indices, oneWay: true });", [2769]],
  ["useMeshCollider(bvh, { oneWay: true });", [2769]],
  ['useMeshCollider("./a.glb", { oneWay: true });', [2769]],
  // The service keeps its own name.
  [
    'usePhysics3D().addCollider(id, { shape: { type: "mesh", vertices, indices }, isSensor: true });',
    [],
  ],
];

describe("3D mesh options", () => {
  it("mesh options", () => check(meshImports, meshes), 60_000);
});

const fieldImports = [
  'import { useHeightfieldCollider } from "../../src/index.js";',
  'import type { BodyCollider } from "@gwenjs/physics-core";',
  "declare const heights: Float32Array;",
];

const grid = "heights, rows: 2, cols: 2";
const fields: typeof calls = [
  [
    `const field = useHeightfieldCollider({ ${grid}, friction: 1, restitution: 1, material: "ice", layer: 1, mask: 1 });`,
    [],
  ],
  ["const handle: BodyCollider = field;", []],
  ["field.update(heights);", []],
  ...[
    "isSensor: true",
    "sensor: true",
    "oneWay: true",
    "offsetX: 1",
    "offsetY: 1",
    "offsetZ: 1",
  ].map((option): [string, number[]] => [
    `useHeightfieldCollider({ ${grid}, ${option} });`,
    [2353],
  ]),
];

describe("3D heightfield options", () => {
  it("heightfield options", () => check(fieldImports, fields), 60_000);
});
