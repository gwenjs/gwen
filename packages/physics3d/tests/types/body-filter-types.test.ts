/** A 3D body has no `layer` and no `mask`, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { useDynamicBody, useKinematicBody, useStaticBody } from "../../src/index.js";',
  'import type { StaticBodyOptions } from "../../src/index.js";',
  'declare const options: StaticBodyOptions<"3d">;',
];

/**
 * Each call and the codes it must report. 2353: an unknown property. 2561: the same, with a near
 * name (`mass`).
 */
const calls: [call: string, codes: number[]][] = [
  ["useStaticBody();", []],
  ["useStaticBody({});", []],
  ["useStaticBody(options);", []],
  ['useStaticBody({ isSensor: true, material: "ice" });', []],
  ["useDynamicBody({ mass: 1 });", []],
  ["useKinematicBody({ fixedRotation: true });", []],
  ["useStaticBody({ layer: 1 });", [2353]],
  ["useStaticBody({ mask: 1 });", [2353]],
  ["useDynamicBody({ layer: 1 });", [2353]],
  ["useDynamicBody({ mask: 1 });", [2561]],
  ["useKinematicBody({ layer: 1 });", [2353]],
  ["useKinematicBody({ mask: 1 });", [2353]],
];

describe("3D body filter types", () => {
  it("3d body filter is a type error", () => {
    const file = `${dir}/tests/types/__body-filter-types.ts`;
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
