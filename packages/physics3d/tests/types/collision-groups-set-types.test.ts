/** `setGroup` on the 3D handles, proven by the TypeScript compiler on the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { defineCollisions, useBoxCollider, useCapsuleCollider, useCompoundCollider, useConvexCollider, useHeightfieldCollider, useMeshCollider, useSphereCollider } from "../../src/index.js";',
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "declare const points: Float32Array;",
  "declare const triangles: Uint32Array;",
];

/** Each handle of one collider. */
const handles = [
  "useBoxCollider({ w: 1, h: 1 })",
  "useSphereCollider({ radius: 1 })",
  "useCapsuleCollider({ radius: 1, height: 2 })",
  "useConvexCollider({ vertices: points })",
  "useMeshCollider({ vertices: points, indices: triangles })",
  "useHeightfieldCollider({ heights: points, rows: 2, cols: 2 })",
  "useCompoundCollider({ shapes: [] }).colliders[0]?",
];

/** 2345: a wrong argument. 2551: no such property, a near one exists. */
const calls: [call: string, codes: number[]][] = handles.flatMap((handle) => [
  [`${handle}.setGroup(Groups.ground);`, []],
  [`${handle}.setGroup("ground");`, [2345]],
  [`${handle}.setGroup(Groups.grund);`, [2551]],
]);

describe("3D setGroup types, compiled against the physics3d sources", () => {
  it("set types", () => {
    const file = `${dir}/tests/types/__set-group-types.ts`;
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
    // The call beside each code, so a failure names the handle.
    const found = program.getSemanticDiagnostics(source).map((d) => {
      const { line = 0 } = source?.getLineAndCharacterOfPosition(d.start ?? 0) ?? {};
      return [text.split("\n")[line], d.code];
    });
    const expected = calls.flatMap(([call, codes]) => codes.map((code) => [call, code]));
    expect(found).toEqual(expected);
  }, 60_000);
});
