/**
 * `WasmEnginePhysics3D` is the physics3d package's name for `Physics3DWasmBridge`. The snippet is
 * compiled against the physics3d sources and must carry no diagnostic: the import resolves and
 * each type is assignable to the other. Harness copied from `bridge-required.test.ts`.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const snippetPath = `${packageDir}/tests/types/__wasm-engine-alias.ts`;
const snippet = [
  'import type { Physics3DWasmBridge, WasmEnginePhysics3D } from "../../src/plugin/bridge.js";',
  "declare const bridge: Physics3DWasmBridge;",
  "declare const engine: WasmEnginePhysics3D;",
  "export const fromBridge: WasmEnginePhysics3D = bridge;",
  "export const fromEngine: Physics3DWasmBridge = engine;",
].join("\n");

/** Compiles the snippet with the package tsconfig and returns what it reports, as (line, code). */
function compileSnippet(): { line: number; code: number }[] {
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

describe("WasmEnginePhysics3D, compiled against the physics3d sources", () => {
  it("WasmEnginePhysics3D and Physics3DWasmBridge are assignable to each other with no diagnostic", () => {
    expect(compileSnippet()).toEqual([]);
  }, 60_000);
});
