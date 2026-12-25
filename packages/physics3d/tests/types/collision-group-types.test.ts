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
  ["useBoxCollider({ ...options, mask: 4 });", []],
  ['export interface Crate extends BoxColliderOptions<"3d"> { readonly hp: number }', []],
  ["useBoxCollider({ w: 1, h: 1, group: Groups.player, layer: 1, mask: 1 });", []],
  ["useBoxCollider({ w: 1, h: 1, group: Groups.plyer });", [2551]],
  ['useSphereCollider({ radius: 1, group: "player" });', [2322]],
  ['useCapsuleCollider({ radius: 1, height: 1, group: "player" });', [2322]],
  ["useBoxCollider({ w: 1, h: 1, grup: Groups.player });", [2561]],
];

describe("3D collision group types", () => {
  it("3d type error", () => {
    const file = `${dir}/tests/types/__collision-group-types.ts`;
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
    expect(found).toEqual(expected);
  }, 60_000);
});
