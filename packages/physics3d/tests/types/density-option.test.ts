/** `density` on the 3D colliders (#2009), compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const imports = [
  'import { useBoxCollider, useCapsuleCollider, useCompoundCollider, useConvexCollider, useHeightfieldCollider, useMeshCollider, useSphereCollider } from "../../src/index.js";',
  'import type { BoxColliderOptions, CapsuleColliderOptions, SphereColliderOptions } from "@gwenjs/physics-core";',
  "declare const vertices: Float32Array;",
  "declare const indices: Uint32Array;",
];

const box = 'type: "box", halfX: 1, halfY: 1, halfZ: 1';

/** Each line and the codes it must report. 2353: an unknown property. 2769: no overload takes it. */
const calls: [call: string, codes: number[]][] = [
  ["useBoxCollider({ w: 1, h: 1, density: 2 });", []],
  ["useSphereCollider({ radius: 1, sensor: true, density: 2 });", []],
  ["useCapsuleCollider({ radius: 1, height: 1, density: 0 });", []],
  ["useConvexCollider({ vertices, density: 2 });", []],
  [`useCompoundCollider({ shapes: [{ ${box}, density: 2 }] });`, []],
  ['useCompoundCollider({ shapes: [{ type: "sphere", radius: 1, density: 2 }] });', []],
  [
    'useCompoundCollider({ shapes: [{ type: "capsule", radius: 1, halfHeight: 1, density: 2 }] });',
    [],
  ],
  ['export interface Crate extends BoxColliderOptions<"3d"> { readonly hp: number }', []],
  ['export interface Ball extends SphereColliderOptions<"3d"> { readonly hp: number }', []],
  ['export interface Rod extends CapsuleColliderOptions<"3d"> { readonly hp: number }', []],
  ["useMeshCollider({ vertices, indices, density: 2 });", [2769]],
  ["useHeightfieldCollider({ heights: vertices, rows: 2, cols: 2, density: 2 });", [2353]],
];

/** What `lines` report after `imports`, as `[line, code]`. */
function reported(lines: readonly string[]) {
  const file = `${dir}/tests/types/__density-option.ts`;
  const text = lines.join("\n");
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
  return program
    .getSemanticDiagnostics(source)
    .map((d) => [source?.getLineAndCharacterOfPosition(d.start ?? 0).line, d.code]);
}

describe("3D density option", () => {
  it("the five 3D colliders take density, mesh and heightfield refuse it", () => {
    const expected = calls.flatMap(([, codes], i) =>
      codes.map((code) => [i + imports.length, code]),
    );
    expect(reported([...imports, ...calls.map(([call]) => call)])).toEqual(expected);
  }, 60_000);
});
