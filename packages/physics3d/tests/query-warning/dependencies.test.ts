import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const srcRoot = path.join(pkgRoot, "src");
const warningRoot = path.join(srcRoot, "query-warning");

function dependenciesOf(manifestPath: string): Record<string, string> {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const found: unknown =
    typeof parsed === "object" && parsed !== null && "dependencies" in parsed
      ? parsed.dependencies
      : undefined;
  const out: Record<string, string> = {};
  if (typeof found !== "object" || found === null) return out;
  for (const [name, range] of Object.entries(found)) {
    if (typeof range === "string") out[name] = range;
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

/** Specifier of every import, export-from, `import()` and `import x = require()`. Comments and strings do not count. */
function specifiersOf(file: string): string[] {
  const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text);
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    }
    if (
      ts.isExternalModuleReference(node) &&
      node.expression !== undefined &&
      ts.isStringLiteral(node.expression)
    ) {
      found.push(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/** Names of the top-level `export function` declarations of a file. */
function exportedFunctions(file: string): string[] {
  const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  return tree.statements.flatMap((statement) => {
    if (!ts.isFunctionDeclaration(statement) || statement.name === undefined) return [];
    const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    return exported === true ? [statement.name.text] : [];
  });
}

describe("query-warning dependencies", () => {
  it("declares oxc deps and imports no @gwenjs/vite in src", () => {
    const own = dependenciesOf(path.join(pkgRoot, "package.json"));
    const vite = dependenciesOf(path.join(pkgRoot, "../vite/package.json"));
    expect(own["oxc-parser"]).toBe(vite["oxc-parser"]);
    expect(own["oxc-walker"]).toBe(vite["oxc-walker"]);
    expect(own["oxc-parser"]).toBeDefined();
    expect(own["oxc-walker"]).toBeDefined();

    const everySpecifier = sourceFiles(srcRoot).flatMap((file) =>
      specifiersOf(file).map((specifier) => ({ file: path.relative(srcRoot, file), specifier })),
    );
    const fromVite = everySpecifier.filter(
      ({ specifier }) => specifier === "@gwenjs/vite" || specifier.startsWith("@gwenjs/vite/"),
    );
    expect(fromVite).toEqual([]);

    const warningFiles = sourceFiles(warningRoot);
    const helpers = warningFiles.flatMap(exportedFunctions);
    for (const name of ["parseModule", "isCallTo", "getCallArgs", "getFunctionBodyStatements"]) {
      expect(helpers, name).toContain(name);
    }
    const warningSpecifiers = warningFiles.flatMap(specifiersOf);
    const allowed = new Set(["oxc-parser", "oxc-walker", "@gwenjs/schema", "vite"]);
    const external = warningSpecifiers.filter((specifier) => !specifier.startsWith("."));
    expect(external.filter((specifier) => !allowed.has(specifier))).toEqual([]);
    expect(warningSpecifiers.filter((s) => s.startsWith("..") && s.includes("oxc"))).toEqual([]);
  });
});
