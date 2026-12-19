/**
 * Compiler helpers of the type-name tests: the package sources in one TypeScript program, and the
 * symbols its entry exports. A runtime check cannot see a type, and `expectTypeOf` cannot tell
 * two structurally equal types apart, so these tests ask the compiler.
 */
import ts from "typescript";

/**
 * Package path from the URL of a test file and the relative path up to the package (`..` from
 * `tests`, `../..` from `tests/types`). No trailing slash, no Windows slash.
 */
export function packageDirOf(metaUrl: string, up: string): string {
  return decodeURIComponent(new URL(up, metaUrl).pathname)
    .replace(/^\/([A-Za-z]:)/, "$1")
    .replace(/\/$/, "");
}

/** The package sources, compiled with the package tsconfig and nothing emitted. */
export function createPackageProgram(packageDir: string): ts.Program {
  const config = ts.readConfigFile(`${packageDir}/tsconfig.json`, (file) => ts.sys.readFile(file));
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir);
  return ts.createProgram(parsed.fileNames, {
    ...parsed.options,
    noEmit: true,
    composite: false,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
  });
}

/** Every symbol exported by `src/index.ts`, types included, with its aliases resolved. */
export function entryExports(program: ts.Program, packageDir: string): Map<string, ts.Symbol> {
  const entry = program.getSourceFile(`${packageDir}/src/index.ts`);
  if (entry === undefined) throw new Error("src/index.ts is not in the program");
  const checker = program.getTypeChecker();
  const moduleSymbol = checker.getSymbolAtLocation(entry);
  if (moduleSymbol === undefined) throw new Error("src/index.ts has no module symbol");
  const exported = new Map<string, ts.Symbol>();
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const target =
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
    exported.set(symbol.getName(), target);
  }
  return exported;
}

/** The return type as written on the declaration of an exported function, or `undefined`. */
export function writtenReturnType(symbol: ts.Symbol): string | undefined {
  for (const declaration of symbol.declarations ?? []) {
    if (ts.isFunctionDeclaration(declaration) && declaration.type !== undefined) {
      return declaration.type.getText();
    }
  }
  return undefined;
}
