/**
 * `@gwenjs/core/internal` exports no `WasmEnginePhysics3D`: the 3D type is `Physics3DWasmBridge` in
 * this package. The compiler proves it, because a runtime check cannot see a type: the snippet is
 * compiled against the core and physics3d sources, and the import must be refused on its one line.
 * TS2305 is "Module has no exported member". Harness copied from `bridge-required.test.ts`.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

type Reported = { line: number; code: number };

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const snippetPath = `${packageDir}/tests/types/__core-internal-no-3d-export.ts`;
const snippet = [
  'import type { WasmEnginePhysics3D } from "@gwenjs/core/internal";',
  "export type Kept = WasmEnginePhysics3D;",
].join("\n");

/** Compiles the snippet with the package tsconfig and returns what it reports, as (line, code). */
function compileSnippet(): Reported[] {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  // Same overrides as tsconfig.test.json: the snippet lives outside `src`, nothing is emitted.
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    composite: false,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
    // The snippet imports a core entry outside `src`: without a wider root, TS6059 hides the result.
    rootDir: ts.sys.resolvePath(`${packageDir}/../..`),
  };
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => file === snippetPath || base.fileExists(file),
    readFile: (file) => (file === snippetPath ? snippet : base.readFile(file)),
    getSourceFile: (file, languageVersion, onError, shouldCreate) =>
      file === snippetPath
        ? ts.createSourceFile(file, snippet, languageVersion)
        : base.getSourceFile(file, languageVersion, onError, shouldCreate),
  };
  const program = ts.createProgram([...parsed.fileNames, snippetPath], options, host);
  const file = program.getSourceFile(snippetPath);
  if (file === undefined) throw new Error("the snippet is not in the program");
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]
    .map((d) => ({
      line: file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
      code: d.code,
    }))
    .sort((a, b) => a.line - b.line || a.code - b.code);
}

describe("@gwenjs/core/internal, compiled against the core and physics3d sources", () => {
  let reported: Reported[] = [];

  // One program; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippet();
  }, 60_000);

  it("@gwenjs/core/internal exports no WasmEnginePhysics3D", () => {
    // Line 1 is refused; the use on line 2 is silent, as a refused name has an error type.
    expect(reported).toEqual([{ line: 1, code: 2305 }]);
  });
});
