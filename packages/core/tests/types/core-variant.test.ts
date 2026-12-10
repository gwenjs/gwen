/**
 * `CoreVariant` is the schema build-name type, so a module can declare a build the core never
 * listed. The compiler proves it: a runtime check cannot see a type, so each snippet is compiled
 * against the core sources in one program and the test asserts the diagnostics of each snippet.
 * A line that holds is silent. Harness copied from `surface-default.test.ts`.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

type Reported = { line: number; code: number };

const packageDir = decodeURIComponent(new URL("../..", import.meta.url).pathname)
  .replace(/^\/([A-Za-z]:)/, "$1")
  .replace(/\/$/, "");

const snippets = {
  root: [
    'import type { CoreVariant } from "../../src/index.js";',
    'export const declared: CoreVariant = "custom";',
    'export const old: CoreVariant[] = ["light", "physics2d", "physics3d"];',
  ],
  node: [
    'import type { CoreVariant } from "../../src/node.js";',
    'export const declared: CoreVariant = "custom";',
    'export const old: CoreVariant[] = ["light", "physics2d", "physics3d"];',
  ],
  option: [
    'import type { GwenEngineOptions } from "../../src/index.js";',
    'export const declared: GwenEngineOptions = { variant: "custom" };',
    'export const light: GwenEngineOptions = { variant: "light" };',
    'export const twoD: GwenEngineOptions = { variant: "physics2d" };',
    'export const threeD: GwenEngineOptions = { variant: "physics3d" };',
  ],
  engine: [
    'import type { CoreVariant, GwenEngine } from "../../src/index.js";',
    'export const declared: GwenEngine["variant"] = "custom";',
    'export const old: GwenEngine["variant"][] = ["light", "physics2d", "physics3d"];',
    "export const read = (engine: GwenEngine): CoreVariant => engine.variant;",
  ],
} satisfies Record<string, string[]>;

type SnippetName = keyof typeof snippets;
const names: SnippetName[] = ["root", "node", "option", "engine"];
const snippetPath = (name: SnippetName): string =>
  `${packageDir}/tests/types/__core-variant-${name}.ts`;

/** Compiles every snippet in one program, with the package tsconfig, and returns what each reports. */
function compileSnippets(): Map<SnippetName, Reported[]> {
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
    rootDir: ts.sys.resolvePath(`${packageDir}/../..`),
  };
  const texts = new Map<string, string>(
    names.map((name) => [snippetPath(name), snippets[name].join("\n")]),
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

describe("CoreVariant, compiled against the core sources", () => {
  let reported = new Map<SnippetName, Reported[]>();

  beforeAll(() => {
    reported = compileSnippets();
  }, 120_000);

  it("CoreVariant accepts a build name declared by a module", () => {
    expect({
      root: reported.get("root"),
      node: reported.get("node"),
      option: reported.get("option"),
      engine: reported.get("engine"),
    }).toEqual({ root: [], node: [], option: [], engine: [] });
  });
});
