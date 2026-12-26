/** `contact.otherGroup` in 3D, proven by the TypeScript compiler on the physics3d sources. */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createPackageProgram, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");
const snippet = `${packageDir}/tests/types/__other-group.ts`;

/** One line, and the diagnostic TypeScript must report on it (none when absent). */
const lines: [source: string, code?: number][] = [
  [
    'import { defineCollisions, onAnyContact, onContact, type PhysicsGroup } from "../../src/index.js";',
  ],
  ["const Groups = defineCollisions({ enemy: [] });"],
  ["declare const own: Parameters<Parameters<typeof onContact>[0]>[1];"],
  ["declare const any: Parameters<Parameters<typeof onAnyContact>[0]>[2];"],
  ["export const a: boolean = own.otherGroup === Groups.enemy;"],
  ["export const b: boolean = any.otherGroup === Groups.enemy;"],
  ["export const c: PhysicsGroup | undefined = own.otherGroup;"],
  ["export const d: PhysicsGroup | undefined = any.otherGroup;"],
  // 2540: a read-only property. 2322: a type that is not assignable.
  ["own.otherGroup = Groups.enemy;", 2540],
  ["any.otherGroup = Groups.enemy;", 2540],
  ["export const e: string | undefined = own.otherGroup;", 2322],
  ["export const f: string | undefined = any.otherGroup;", 2322],
  ["export const g: PhysicsGroup = own.otherGroup;", 2322],
];

/** The line and the code of each diagnostic of the snippet, over the package sources. */
function reported(): [line: number, code: number][] {
  const sources = createPackageProgram(packageDir);
  const options = sources.getCompilerOptions();
  const base = ts.createCompilerHost(options, true);
  const text = lines.map(([source]) => source).join("\n");
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => file === snippet || base.fileExists(file),
    getSourceFile: (file, version, ...rest) =>
      file === snippet
        ? ts.createSourceFile(file, text, version)
        : base.getSourceFile(file, version, ...rest),
  };
  const program = ts.createProgram([...sources.getRootFileNames(), snippet], options, host);
  const file = program.getSourceFile(snippet);
  if (file === undefined) throw new Error("the snippet is not in the program");
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]
    .map((d): [number, number] => [
      file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
      d.code,
    ])
    .sort(([a], [b]) => a - b);
}

describe("3D contact.otherGroup types, compiled against the physics3d sources", () => {
  it("other group types", () => {
    const expected = lines.flatMap(([, code], index) =>
      code === undefined ? [] : [[index + 1, code]],
    );
    expect(reported()).toEqual(expected);
  }, 60_000);
});
