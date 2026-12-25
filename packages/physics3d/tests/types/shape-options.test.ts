/** The options of the 3D box, sphere and capsule, compiled against the physics3d sources. */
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

const file = `${dir}/tests/types/__shape-options.ts`;
const text = [
  'import { useBoxCollider, useCapsuleCollider, useSphereCollider } from "../../src/index.js";',
  ...calls.map(([call]) => call),
].join("\n");

describe("3D round shape options", () => {
  it("round shape options", () => {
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
    const expected = calls.flatMap(([, codes], i) => codes.map((code) => [i + 1, code]));
    expect(found).toEqual(expected);
  }, 60_000);
});
