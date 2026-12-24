/** The step list of `useSequence`, compiled against the core sources: a runtime check cannot see a type. */
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const file = `${packageDir}/tests/types/__use-sequence-steps.ts`;
const lines = [
  'import { useSequence } from "../../src/tween/index.js";',
  "declare const fire: (count: number) => number;",
  "useSequence([() => fire(3), { wait: 1 }, () => {}]);",
  "useSequence([{ delay: 1 }]);",
  "useSequence([fire]);",
];
const optionLines = [
  'import { useSequence } from "../../src/tween/index.js";',
  "useSequence([], { repeat: true });",
  "useSequence([], { repeat: 1 });",
  "useSequence([], { loop: true });",
];
function refusedLines(snippet: string[]): number[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    `${packageDir}/tsconfig.json`,
    { noEmit: true, composite: false, rootDir: ts.sys.resolvePath(`${packageDir}/../..`) },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error("no tsconfig");
  const text = snippet.join("\n");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === file || fileExists(path);
  host.readFile = (path) => (path === file ? text : readFile(path));
  const program = ts.createProgram([file], parsed.options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error("the snippet is not in the program");
  const reported = ts
    .getPreEmitDiagnostics(program, source)
    .map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(reported)].sort((a, b) => a - b);
}

describe("useSequence, compiled against the core sources", () => {
  it("step shapes", () => {
    expect(refusedLines(lines)).toEqual([4, 5]);
  }, 120_000);

  it("repeat option", () => {
    expect(refusedLines(optionLines)).toEqual([3, 4]);
  }, 120_000);
});
