/**
 * `PathWaypoint3D` is exported by the physics3d index, proven by the TypeScript compiler.
 * The snippet is compiled against the physics3d sources in one program, and the test asserts
 * that it reports no diagnostic. Harness copied from `removed-surface.test.ts`.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

type Reported = { line: number; code: number };

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const snippetPath = `${packageDir}/tests/types/__path-waypoint-export.ts`;

// The element is taken with for-of: an index would read `T | undefined` under noUncheckedIndexedAccess.
const snippet = [
  'import type { PathWaypoint3D, Physics3DAPI } from "../../src/index.js";',
  "declare const api: Physics3DAPI;",
  'declare const a: Parameters<Physics3DAPI["findPath3D"]>[0];',
  'declare const b: Parameters<Physics3DAPI["findPath3D"]>[1];',
  "export const waypoints: PathWaypoint3D[] = [];",
  "for (const w of api.findPath3D(a, b)) {",
  "  const p: PathWaypoint3D = w;",
  "  waypoints.push(p);",
  "}",
].join("\n");

/** Compiles the snippet with the package tsconfig and returns what it reports. */
function compileSnippet(): Reported[] {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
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

describe("physics3d index exports PathWaypoint3D, compiled against the physics3d sources", () => {
  let reported: Reported[] = [];

  // One program; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippet();
  }, 60_000);

  it("PathWaypoint3D takes a findPath3D element, no diagnostic", () => {
    expect(reported).toEqual([]);
  });
});
