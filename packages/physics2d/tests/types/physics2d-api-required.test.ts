/**
 * `findPath` and `isDebugEnabled` are required members of `Physics2DAPI`, proven by the TypeScript
 * compiler. A call with no guard compiles only when the member is not optional, and an object
 * that lacks one is refused only then too, so each snippet is compiled against the physics2d
 * sources in one program, and the test asserts the diagnostic code on each line.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

/** One snippet line, and the diagnostic code TypeScript must report on it (none when absent). */
type SnippetLine = readonly [source: string, code?: number];
type Reported = { line: number; code: number };

// The type tests compile without Node types, so the file URL gives the package path (with no
// trailing slash, and no slash before a Windows drive letter).
const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const header: SnippetLine[] = [['import type { Physics2DAPI } from "../../src/index.js";']];

// 2741: a property is missing in the object. 2739: two to four properties are missing.
const snippets = {
  accepted: [
    ...header,
    ["declare const physics: Physics2DAPI;"],
    [
      "export const path: Array<{ x: number; y: number }> = physics.findPath({ x: 0, y: 0 }, { x: 1, y: 0 });",
    ],
    ["export const debug: boolean = physics.isDebugEnabled();"],
    // The forms a reader may still write.
    ["export const chained = physics.findPath?.({ x: 0, y: 0 }, { x: 1, y: 0 });"],
    ["export const guarded = physics.isDebugEnabled ? physics.isDebugEnabled() : false;"],
  ],
  refused: [
    ...header,
    ['declare const noFind: Omit<Physics2DAPI, "findPath">;'],
    ['declare const noDebug: Omit<Physics2DAPI, "isDebugEnabled">;'],
    ['declare const neither: Omit<Physics2DAPI, "findPath" | "isDebugEnabled">;'],
    ["export const a: Physics2DAPI = noFind;", 2741],
    ["export const b: Physics2DAPI = noDebug;", 2741],
    ["export const c: Physics2DAPI = neither;", 2739],
    // Control: the full service is a Physics2DAPI.
    ["declare const full: Physics2DAPI;"],
    ["export const d: Physics2DAPI = full;"],
  ],
} satisfies Record<string, SnippetLine[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = ["accepted", "refused"];
const snippetPath = (name: SnippetName): string =>
  `${packageDir}/tests/types/__physics2d-api-${name}.ts`;

/** The diagnostic each snippet line must carry, as (1-based line, code). */
function expectedOf(name: SnippetName): Reported[] {
  return snippets[name].flatMap(([, code], index) =>
    code === undefined ? [] : [{ line: index + 1, code }],
  );
}

/** Compiles every snippet in one program, with the package tsconfig, and returns what each reports. */
function compileSnippets(): Map<SnippetName, Reported[]> {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  // Same overrides as tsconfig.test.json: the snippets live outside `src`, nothing is emitted.
  const options: ts.CompilerOptions = {
    ...parsed.options,
    noEmit: true,
    composite: false,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
  };
  const texts = new Map<string, string>(
    names.map((name) => [snippetPath(name), snippets[name].map(([source]) => source).join("\n")]),
  );
  const base = ts.createCompilerHost(options, true);
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => texts.has(file) || base.fileExists(file),
    readFile: (file) => texts.get(file) ?? base.readFile(file),
    getSourceFile: (file, languageVersion, onError, shouldCreate) => {
      const text = texts.get(file);
      return text === undefined
        ? base.getSourceFile(file, languageVersion, onError, shouldCreate)
        : ts.createSourceFile(file, text, languageVersion);
    },
  };
  const program = ts.createProgram([...parsed.fileNames, ...texts.keys()], options, host);

  const reported = new Map<SnippetName, Reported[]>();
  for (const name of names) {
    const file = program.getSourceFile(snippetPath(name));
    if (file === undefined) throw new Error(`snippet ${name} is not in the program`);
    const diagnostics = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ];
    reported.set(
      name,
      diagnostics
        .map((d) => ({
          line: file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
          code: d.code,
        }))
        .sort((a, b) => a.line - b.line || a.code - b.code),
    );
  }
  return reported;
}

describe("Physics2DAPI required members, compiled against the physics2d sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    reported = compileSnippets();
  }, 60_000);

  it("a call of findPath and isDebugEnabled with no guard compiles with no diagnostic", () => {
    expect(reported.get("accepted")).toEqual([]);
  });

  it("a service object with no findPath or no isDebugEnabled is not a Physics2DAPI, with the exact diagnostic per line", () => {
    expect(reported.get("refused")).toEqual(expectedOf("refused"));
  });
});
