import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/** The specifier of a module reference, whichever form it takes. */
function specifierOf(node: ts.Node): string | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier.text;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference) &&
    ts.isStringLiteral(node.moduleReference.expression)
  ) {
    return node.moduleReference.expression.text;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return ts.isStringLiteral(node.argument.literal) ? node.argument.literal.text : undefined;
  }
  if (ts.isCallExpression(node) && node.arguments.length > 0) {
    const [first] = node.arguments;
    const isImportCall = node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
    if ((isImportCall || isRequire) && first !== undefined && ts.isStringLiteral(first)) {
      return first.text;
    }
  }
  return undefined;
}

/** Every import specifier of one source text: static, type, dynamic, re-export, require. */
export function importSpecifiers(text: string, fileName = "probe.ts"): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node);
    if (specifier !== undefined) found.push(specifier);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true));
  return found;
}

const SCRIPT_FILE = /\.(?:ts|mts|js|mjs)$/;

/** Script files under `dir`, found by walking the file system, minus the skipped directories. */
export function walkScripts(dir: string, skip: (absolute: string) => boolean): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (skip(absolute)) continue;
    if (entry.isDirectory()) files.push(...walkScripts(absolute, skip));
    else if (SCRIPT_FILE.test(entry.name)) files.push(absolute);
  }
  return files;
}

/** `file: specifier` lines of every file whose specifiers fail `allowed`. */
export function offenders(
  files: readonly string[],
  allowed: (specifier: string) => boolean,
): string[] {
  const lines: string[] = [];
  for (const file of files) {
    for (const specifier of importSpecifiers(readFileSync(file, "utf8"), file)) {
      if (!allowed(specifier)) lines.push(`${file}: ${specifier}`);
    }
  }
  return lines.sort();
}

/** True for `@gwenjs/core` and for any `@gwenjs/core/<x>`. */
export function isCorePath(specifier: string): boolean {
  return specifier === "@gwenjs/core" || specifier.startsWith("@gwenjs/core/");
}

/** Sources may import the testing entry of core and nothing else of core, no `#gwen/<x>` entry. */
export function allowedInSource(specifier: string): boolean {
  if (specifier.startsWith("#gwen/")) return false;
  return !isCorePath(specifier) || specifier === "@gwenjs/core/testing";
}

/** Tests and helpers may import the testing and node entries of core. */
export function allowedInTests(specifier: string): boolean {
  return (
    !isCorePath(specifier) ||
    specifier === "@gwenjs/core/testing" ||
    specifier === "@gwenjs/core/node"
  );
}
