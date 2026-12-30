import ts from "typescript";
import { engineEntryTarget } from "./engine-entries.js";
import { scanImports } from "./import-sources.js";
import {
  listDeclarationFiles,
  listRuntimeFiles,
  listTestFiles,
  parseSource,
  readSourceText,
} from "./source-files.js";
import type { SourceFile } from "./source-files.js";

/**
 * Package name of a module specifier. `@scope/name/sub` counts as `@scope/name`.
 * A relative specifier is not a package.
 */
export function packageOf(specifier: string): string | undefined {
  if (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  ) {
    return undefined;
  }
  const parts = specifier.split("/");
  const size = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, size).join("/");
  if (name === "" || name === "@") return undefined;
  return name;
}

function addPackage(names: Set<string>, specifier: string): void {
  // `#gwen/<x>` is an import of its target; an id with no row names no package.
  const name = packageOf(engineEntryTarget(specifier) ?? specifier);
  if (name !== undefined) names.add(name);
}

/** `declare module "<name>"` with a string name. A comment is not a declaration. */
function collectDeclared(source: ts.SourceFile, names: Set<string>): void {
  const visit = (node: ts.Node): void => {
    if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      addPackage(names, node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/** One file: imports when `imports` is set, and every string `declare module` either way. */
async function collectFile(file: SourceFile, names: Set<string>, imports: boolean): Promise<void> {
  const text = await readSourceText(file);
  if (text === undefined) return;
  const source = parseSource(file, text);
  if (imports) {
    for (const site of scanImports(source)) addPackage(names, site.specifier);
  }
  collectDeclared(source, names);
}

/** The files of `src` that are not test files. */
async function listSourceScripts(root: string): Promise<readonly SourceFile[]> {
  const testPaths = new Set((await listTestFiles(root)).map((file) => file.relative));
  return (await listRuntimeFiles(root)).filter((file) => !testPaths.has(file.relative));
}

/** Whether a non-test script file of `src` imports a specifier that `matches`. */
export async function sourceImports(
  root: string,
  matches: (specifier: string) => boolean,
): Promise<boolean> {
  for (const file of await listSourceScripts(root)) {
    const text = await readSourceText(file);
    if (text === undefined) continue;
    if (scanImports(parseSource(file, text)).some((site) => matches(site.specifier))) return true;
  }
  return false;
}

/**
 * Package names used by the non-test script files of `src` (`listRuntimeFiles` minus
 * `listTestFiles`) through `scanImports`, and by `declare module "<name>"` in those files and in
 * the `.d.ts` files under `src`. A subpath counts for its package. One file is read at a time.
 */
export async function usedPackages(root: string): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  for (const file of await listSourceScripts(root)) await collectFile(file, names, true);
  const declarations = (await listDeclarationFiles(root)).filter((file) =>
    file.relative.startsWith("src/"),
  );
  for (const file of declarations) await collectFile(file, names, false);
  return names;
}
