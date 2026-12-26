/** `group` on the 3D box, sphere and capsule, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { defineCollisions, useBoxCollider, useCapsuleCollider, useSphereCollider } from "../../src/index.js";',
  'import type { PhysicsGroup } from "../../src/index.js";',
  'import type { BoxColliderOptions } from "@gwenjs/physics-core";',
  'const Groups = defineCollisions({ player: ["ground"], ground: [] });',
  'declare const options: BoxColliderOptions<"3d">;',
];

/**
 * Each call and the codes it must report. 2551: no such property, a near one exists. 2322: a wrong
 * type. 2561: an unknown option, near.
 */
const calls: [call: string, codes: number[]][] = [
  ["export const player: PhysicsGroup = Groups.player;", []],
  ["useBoxCollider({ w: 1, h: 1, group: player });", []],
  ["useSphereCollider({ radius: 1, group: Groups.ground });", []],
  ["useCapsuleCollider({ radius: 1, height: 1, group: Groups.ground });", []],
  ["useBoxCollider({ ...options });", []],
  ['export interface Crate extends BoxColliderOptions<"3d"> { readonly hp: number }', []],
  ["useBoxCollider({ w: 1, h: 1, group: Groups.plyer });", [2551]],
  ['useSphereCollider({ radius: 1, group: "player" });', [2322]],
  ['useCapsuleCollider({ radius: 1, height: 1, group: "player" });', [2322]],
  ["useBoxCollider({ w: 1, h: 1, grup: Groups.player });", [2561]],
];

/** What each line of `text` reports, as `[line, code]`, against the physics3d sources. */
function reportedOn(name: string, lines: readonly string[]) {
  const file = `${dir}/tests/types/__collision-group-${name}.ts`;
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

/**
 * Each `[before, after]` call with a `layer`, then a `mask`. 2353: an unknown property. 2769: no
 * overload takes it.
 */
function refuses(name: string, lines: string[], calls: [string, string, number?][]) {
  const refused = calls.flatMap(([open, close, code = 2353]) =>
    ["layer: 1", 'mask: "wall"'].map((option) => [`${open}${option}${close}`, code] as const),
  );
  const found = reportedOn(name, [...lines, ...refused.map(([call]) => call)]);
  expect(found).toEqual(refused.map(([, code], i) => [i + lines.length, code]));
}

describe("3D collision group types", () => {
  it("3d type error", () => {
    const found = reportedOn("types", [...head, ...calls.map(([call]) => call)]);
    const expected = calls.flatMap(([, codes], i) => codes.map((code) => [i + head.length, code]));
    expect(found).toEqual(expected);
  }, 60_000);

  it("3d composables refuse layer and mask", () => {
    refuses(
      "composables",
      [
        'import { preloadMeshCollider, useBoxCollider, useBulkStaticBoxes } from "../../src/index.js";',
        'import { useCapsuleCollider, useCompoundCollider, useConvexCollider } from "../../src/index.js";',
        'import { useHeightfieldCollider, useMeshCollider, useSphereCollider } from "../../src/index.js";',
        "declare const vertices: Float32Array;",
        "declare const indices: Uint32Array;",
        'declare const shapes: Parameters<typeof useCompoundCollider>[0]["shapes"];',
        'const handle = preloadMeshCollider("/bvh/floor.bin");',
      ],
      [
        ["useBoxCollider({ w: 1, h: 1, ", " });"],
        ["useSphereCollider({ radius: 1, ", " });"],
        ["useCapsuleCollider({ radius: 1, height: 1, ", " });"],
        ["useMeshCollider({ vertices, indices, ", " });", 2769],
        ["useMeshCollider(handle, { ", " });", 2769],
        ['useMeshCollider("./floor.glb", { ', " });", 2769],
        ["useConvexCollider({ vertices, ", " });"],
        ["useCompoundCollider({ shapes, ", " });"],
        ["useHeightfieldCollider({ heights: vertices, rows: 2, cols: 2, ", " });"],
        ["useBulkStaticBoxes({ positions: vertices, halfExtents: vertices, ", " });"],
      ],
    );
  }, 60_000);

  it("3d service calls refuse layer and mask", () => {
    refuses(
      "service",
      [
        'import type { Physics3DAPI } from "../../src/index.js";',
        "declare const physics: Physics3DAPI;",
        'declare const id: Parameters<Physics3DAPI["addCollider"]>[0];',
        "declare const vertices: Float32Array;",
        "declare const indices: Uint32Array;",
        'const shape = { type: "sphere", radius: 1 } as const;',
      ],
      [
        ["physics.addCollider(id, { shape, ", " });"],
        ["physics.createBody(id, { colliders: [{ shape, ", " }] });"],
        ["physics.addCompoundCollider(id, { shapes: [], ", " });"],
        ["physics.bulkSpawnStaticBoxes({ positions: vertices, halfExtents: vertices, ", " });"],
        ["physics.rebuildMeshCollider(id, 0, vertices, indices, { ", " });"],
      ],
    );
  }, 60_000);
});
