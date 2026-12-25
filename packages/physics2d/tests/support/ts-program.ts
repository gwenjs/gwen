/** Compiler helpers of the type-name tests: `expectTypeOf` cannot tell equal types apart. */
import ts from "typescript";

/** Package path from a test file URL and the way up to the package (no trailing slash). */
export function packageDirOf(metaUrl: string, up: string): string {
  return decodeURIComponent(new URL(up, metaUrl).pathname)
    .replace(/^\/([A-Za-z]:)/, "$1")
    .replace(/\/$/, "");
}

/** The package sources in one program, nothing emitted. */
export function createPackageProgram(dir: string): ts.Program {
  const config = ts.readConfigFile(`${dir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dir);
  return ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true, composite: false });
}

/** Every symbol exported by `src/index.ts`, types included, aliases resolved. */
export function entryExports(program: ts.Program, dir: string): Map<string, ts.Symbol> {
  const entry = program.getSourceFile(`${dir}/src/index.ts`);
  const checker = program.getTypeChecker();
  const moduleSymbol = entry && checker.getSymbolAtLocation(entry);
  if (moduleSymbol === undefined) throw new Error("src/index.ts is not in the program");
  const found = new Map<string, ts.Symbol>();
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const alias = (symbol.flags & ts.SymbolFlags.Alias) !== 0;
    found.set(symbol.getName(), alias ? checker.getAliasedSymbol(symbol) : symbol);
  }
  return found;
}

/** The return type as written on an exported function, or `undefined`. */
export function writtenReturnType(symbol: ts.Symbol | undefined): string | undefined {
  const found = symbol?.declarations?.find(ts.isFunctionDeclaration);
  return found?.type?.getText();
}

/** One snippet line, and the diagnostic code TypeScript must report on it (none when absent). */
type SnippetLine = readonly [source: string, code?: number];
type Reported = { line: number; code: number };

/**
 * Compiles each snippet as `tests/types/<prefix><name>.ts`, in one program over the package
 * sources. Returns what each reports and what it must report.
 */
export function compileSnippets(
  dir: string,
  prefix: string,
  snippets: Record<string, SnippetLine[]>,
) {
  const files = Object.entries(snippets).map(([name, lines]) => ({
    name,
    path: `${dir}/tests/types/${prefix}${name}.ts`,
    text: lines.map(([source]) => source).join("\n"),
    expected: lines.flatMap(([, code], index): Reported[] =>
      code === undefined ? [] : [{ line: index + 1, code }],
    ),
  }));
  const sources = createPackageProgram(dir);
  const options = sources.getCompilerOptions();
  const base = ts.createCompilerHost(options, true);
  const textOf = (file: string) => files.find((snippet) => snippet.path === file)?.text;
  const host: ts.CompilerHost = {
    ...base,
    fileExists: (file) => textOf(file) !== undefined || base.fileExists(file),
    readFile: (file) => textOf(file) ?? base.readFile(file),
    getSourceFile: (file, languageVersion, onError, shouldCreate) => {
      const text = textOf(file);
      return text === undefined
        ? base.getSourceFile(file, languageVersion, onError, shouldCreate)
        : ts.createSourceFile(file, text, languageVersion);
    },
  };
  const roots = [...sources.getRootFileNames(), ...files.map((snippet) => snippet.path)];
  const program = ts.createProgram(roots, options, host);
  const reported = files.map(({ name, path }): [string, Reported[]] => {
    const file = program.getSourceFile(path);
    if (file === undefined) throw new Error(`snippet ${name} is not in the program`);
    const found = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ].map((d) => ({
      line: file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
      code: d.code,
    }));
    return [name, found.sort((a, b) => a.line - b.line || a.code - b.code)];
  });
  return {
    reported: Object.fromEntries(reported),
    expected: Object.fromEntries(files.map(({ name, expected }) => [name, expected])),
  };
}
