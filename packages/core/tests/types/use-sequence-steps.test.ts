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

function refusedLines(): number[] {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (path) => ts.sys.readFile(path));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    composite: false,
    rootDir: ts.sys.resolvePath(`${packageDir}/../..`),
  };
  const text = lines.join("\n");
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (path) => path === file || base.fileExists(path),
    readFile: (path) => (path === file ? text : base.readFile(path)),
    getSourceFile: (path, languageVersion, onError, shouldCreate) =>
      path === file
        ? ts.createSourceFile(path, text, languageVersion)
        : base.getSourceFile(path, languageVersion, onError, shouldCreate),
  };
  const program = ts.createProgram([file], options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error("the snippet is not in the program");
  const diagnostics = ts.getPreEmitDiagnostics(program, source);
  const reported = diagnostics.map(
    (d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
  );
  return [...new Set(reported)].sort((a, b) => a - b);
}

describe("useSequence, compiled against the core sources", () => {
  it("step shapes", () => {
    expect(refusedLines()).toEqual([4, 5]);
  }, 120_000);
});
