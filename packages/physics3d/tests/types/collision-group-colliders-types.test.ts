/** `group` on every other 3D collider, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { defineCollisions, useBulkStaticBoxes, useCompoundCollider, useConvexCollider, useHeightfieldCollider, useMeshCollider } from "../../src/index.js";',
  'import type { Physics3DAPI, Physics3DColliderOptions, PreloadedBvhHandle } from "../../src/index.js";',
  'import type { EntityId } from "@gwenjs/schema";',
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  "declare const points: Float32Array;",
  "declare const triangles: Uint32Array;",
  "declare const handle: PreloadedBvhHandle;",
  "declare const physics: Physics3DAPI;",
  'declare const shape: Physics3DColliderOptions["shape"];',
  "declare const id: EntityId;",
];

/**
 * Each path that takes a group, and the code it must report for a string: 2322 a wrong type, 2769
 * no overload takes it. A misspelt group name is 2551 everywhere.
 */
const paths: [call: (group: string) => string, wrongType: number][] = [
  [(g) => `useConvexCollider({ vertices: points, group: ${g} });`, 2322],
  [(g) => `useCompoundCollider({ shapes: [], group: ${g} });`, 2322],
  [(g) => `useMeshCollider("./x.glb", { group: ${g} });`, 2769],
  [(g) => `useMeshCollider(handle, { group: ${g} });`, 2769],
  [(g) => `useMeshCollider({ vertices: points, indices: triangles, group: ${g} });`, 2769],
  [(g) => `useHeightfieldCollider({ heights: points, rows: 2, cols: 2, group: ${g} });`, 2322],
  [(g) => `physics.addCollider(id, { shape, group: ${g} });`, 2322],
  [(g) => `physics.addCompoundCollider(id, { shapes: [], group: ${g} });`, 2322],
  [(g) => `physics.rebuildMeshCollider(id, 0, points, triangles, { group: ${g} });`, 2322],
  [
    (g) => `physics.bulkSpawnStaticBoxes({ positions: points, halfExtents: points, group: ${g} });`,
    2322,
  ],
  [(g) => `useBulkStaticBoxes({ positions: points, halfExtents: points, group: ${g} });`, 2322],
  [(g) => `physics.createBody(id, { colliders: [{ shape, group: ${g} }] });`, 2322],
];

const calls: [call: string, codes: number[]][] = paths.flatMap(([call, wrongType]) => [
  [call("Groups.ground"), []],
  [call('"ground"'), [wrongType]],
  [call("Groups.grond"), [2551]],
]);

describe("3D collision group types on every collider", () => {
  it("3d type error on every other collider", () => {
    const file = `${dir}/tests/types/__collision-group-colliders-types.ts`;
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
    // The call beside each code, so a failure names the path.
    const found = program.getSemanticDiagnostics(source).map((d) => {
      const { line = 0 } = source?.getLineAndCharacterOfPosition(d.start ?? 0) ?? {};
      return [text.split("\n")[line], d.code];
    });
    const expected = calls.flatMap(([call, codes]) => codes.map((code) => [call, code]));
    expect(found).toEqual(expected);
  }, 60_000);
});
