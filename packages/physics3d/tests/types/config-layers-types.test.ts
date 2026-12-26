/** `layers` in the 3D plugin and module options, compiled against the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createPackageProgram, packageDirOf } from "../support/ts-program";

const dir = packageDirOf(import.meta.url, "../..");

const head = [
  'import { Physics3DPlugin } from "../../src/index.js";',
  'import physics3d from "../../src/module.js";',
];

/** Each call and the codes it must report. 2353: an unknown property. */
const calls: [call: string, codes: number[]][] = [
  ["Physics3DPlugin({ maxEntities: 4 });", []],
  ["physics3d({ maxEntities: 4 });", []],
  ["Physics3DPlugin({ layers: { a: 0 } });", [2353]],
  ["physics3d({ layers: { a: 0 } });", [2353]],
];

describe("3D plugin and module option types", () => {
  it("layers is not a 3D option", () => {
    const file = `${dir}/tests/types/__config-layers-types.ts`;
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
    // The call beside each code, so a failure names it.
    const found = program.getSemanticDiagnostics(source).map((d) => {
      const { line = 0 } = source?.getLineAndCharacterOfPosition(d.start ?? 0) ?? {};
      return [text.split("\n")[line], d.code];
    });
    const expected = calls.flatMap(([call, codes]) => codes.map((code) => [call, code]));
    expect(found).toEqual(expected);
  }, 60_000);
});
