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
