import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** One place a file names a module: its form, its specifier and the names it takes. */
interface Hit {
  form: string;
  specifier: string;
  names: string[];
}

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The only core subpaths a test may name. */
const ALLOWED_CORE_SPECIFIERS = new Set(["@gwenjs/core/testing", "@gwenjs/core/node"]);

/** Core specifiers a test file may use (allowed paths and the `#gwen/*` aliases). */
const SCANNED_SPECIFIERS = new Set([
  "@gwenjs/core",
  "@gwenjs/core/actor",
  "@gwenjs/core/system",
  "@gwenjs/core/internal",
  "@gwenjs/core/testing",
  "@gwenjs/core/node",
  "#gwen/core",
  "#gwen/actor",
  "#gwen/system",
]);

/** Names that live in `@gwenjs/schema`. */
const SCHEMA_NAMES = new Set([
  "Types",
  "EntityId",
  "CoreErrorCodes",
  "MemoryView",
  "EngineErrorPayload",
  "unpackEntityId",
  "createEntityId",
  "entityIndex",
]);

function isCoreSpecifier(specifier: string): boolean {
  return specifier === "@gwenjs/core" || specifier.startsWith("@gwenjs/core/");
}

function isBannedCoreSpecifier(specifier: string): boolean {
  return isCoreSpecifier(specifier) && !ALLOWED_CORE_SPECIFIERS.has(specifier);
}

function importedNames(clause: ts.ImportClause | undefined): string[] {
  if (!clause) return [];
  const names: string[] = [];
  if (clause.name) names.push("default");
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamespaceImport(bindings)) names.push("*");
  if (bindings && ts.isNamedImports(bindings)) {
    for (const element of bindings.elements) {
      names.push((element.propertyName ?? element.name).text);
    }
  }
  return names;
}

function exportedNames(clause: ts.NamedExportBindings | undefined): string[] {
  if (!clause) return ["*"];
  if (!ts.isNamedExports(clause)) return ["*"];
  return clause.elements.map((element) => (element.propertyName ?? element.name).text);
}

/** Every module specifier a source names, with the form and the imported names. */
function collectHits(fileName: string, source: string): Hit[] {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const hits: Hit[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      hits.push({
        form: node.importClause?.isTypeOnly ? "import type" : "import",
        specifier: node.moduleSpecifier.text,
        names: importedNames(node.importClause),
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      hits.push({
        form: "export from",
        specifier: node.moduleSpecifier.text,
        names: exportedNames(node.exportClause),
      });
    } else if (ts.isCallExpression(node)) {
      const first = node.arguments[0];
      const callee = node.expression;
      if (first && ts.isStringLiteralLike(first)) {
        if (callee.kind === ts.SyntaxKind.ImportKeyword) {
          hits.push({ form: "import()", specifier: first.text, names: [] });
        } else if (
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === "vi"
        ) {
          hits.push({ form: `vi.${callee.name.text}`, specifier: first.text, names: [] });
        }
      }
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      hits.push({ form: "import type()", specifier: node.argument.literal.text, names: [] });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return hits;
}

/**
 * Sources of the package outside `src/`; `src` is skipped at the package root only.
 * `tests/fixtures` is skipped too: those files are fake user apps and inputs of the moved tests,
 * so the imports they hold are the data under test, not imports of an integration test.
 */
function listSources(dir: string, atRoot = true): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    if (atRoot && entry.name === "src") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && full === path.join(ROOT, "tests", "fixtures")) continue;
    if (entry.isDirectory()) {
      out.push(...listSources(full, false));
    } else if (/\.(ts|tsx|mts|cts)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function scan(): { file: string; hits: Hit[] }[] {
  return listSources(ROOT).map((file) => ({
    file: path.relative(ROOT, file),
    hits: collectHits(file, readFileSync(file, "utf8")),
  }));
}

function bannedSpecifierHits(hits: Hit[]): string[] {
  return hits
    .filter((hit) => isBannedCoreSpecifier(hit.specifier))
    .map((h) => `${h.form} ${h.specifier}`);
}

function schemaNameHits(hits: Hit[]): string[] {
  return hits
    .filter((hit) => SCANNED_SPECIFIERS.has(hit.specifier))
    .flatMap((hit) =>
      hit.names.filter((name) => SCHEMA_NAMES.has(name)).map((n) => `${hit.specifier} names ${n}`),
    );
}

/** Source text of a `vi` call that names a module, built so this file holds no literal mock call. */
function viCall(method: string, specifier: string): string {
  return `vi.${method}("${specifier}", () => ({}));`;
}

describe("integration core imports", () => {
  it("no integration file imports a core path that tests may not use", () => {
    const samples: [string, string][] = [
      ['import { a } from "@gwenjs/core";', "import @gwenjs/core"],
      ['import type { A } from "@gwenjs/core/actor";', "import type @gwenjs/core/actor"],
      ['import {\n  a,\n  b,\n} from "@gwenjs/core/system";', "import @gwenjs/core/system"],
      ['const m = await import("@gwenjs/core/internal");', "import() @gwenjs/core/internal"],
      ['export { a } from "@gwenjs/core/scene";', "export from @gwenjs/core/scene"],
      ['import { b } from "@gwenjs/core/tween";', "import @gwenjs/core/tween"],
      [viCall("mock", "@gwenjs/core/bridge"), `vi.${"mock"} @gwenjs/core/bridge`],
      [viCall("doMock", "@gwenjs/core"), `vi.${"doMock"} @gwenjs/core`],
    ];
    for (const [source, expected] of samples) {
      expect(bannedSpecifierHits(collectHits("sample.ts", source)), source).toEqual([expected]);
    }
    const clean = [
      'import { createRealEngine } from "@gwenjs/core/testing";',
      'import { createEngine } from "@gwenjs/core/node";',
      'import { defineActor } from "#gwen/actor";',
      viCall("mock", "@gwenjs/core/testing"),
      'const text = "import { a } from \\"@gwenjs/core\\"";',
      '// import { a } from "@gwenjs/core/actor";',
      `/* ${viCall("mock", "@gwenjs/core/internal")} */`,
    ];
    for (const source of clean) {
      expect(bannedSpecifierHits(collectHits("sample.ts", source)), source).toEqual([]);
    }

    const offenders = scan().flatMap(({ file, hits }) =>
      bannedSpecifierHits(hits).map((hit) => `${file}: ${hit}`),
    );
    expect(offenders).toEqual([]);
  });

  it("the scan skips the fixture sources and keeps the test files", () => {
    const listed = listSources(ROOT).map((file) =>
      path.relative(ROOT, file).split(path.sep).join("/"),
    );
    expect(listed.filter((file) => file.startsWith("tests/fixtures/"))).toEqual([]);
    expect(listed.some((file) => /^tests\/[^/]+\.test\.ts$/.test(file))).toBe(true);
  });

  it("no core import names a schema export", () => {
    const samples: [string, string[]][] = [
      ['import { Types } from "#gwen/core";', ["#gwen/core names Types"]],
      ['import type { EntityId } from "@gwenjs/core";', ["@gwenjs/core names EntityId"]],
      ['import { Types as T } from "@gwenjs/core/actor";', ["@gwenjs/core/actor names Types"]],
      ['import { type MemoryView } from "#gwen/system";', ["#gwen/system names MemoryView"]],
      [
        'import {\n  defineComponent,\n  CoreErrorCodes,\n} from "#gwen/core";',
        ["#gwen/core names CoreErrorCodes"],
      ],
      [
        'import { entityIndex } from "@gwenjs/core/internal";',
        ["@gwenjs/core/internal names entityIndex"],
      ],
      [
        'export { unpackEntityId } from "@gwenjs/core/testing";',
        ["@gwenjs/core/testing names unpackEntityId"],
      ],
      ['import { defineComponent } from "#gwen/core";', []],
      ['import { Types } from "@gwenjs/schema";', []],
      ['// import { Types } from "#gwen/core";', []],
    ];
    for (const [source, expected] of samples) {
      expect(schemaNameHits(collectHits("sample.ts", source)), source).toEqual(expected);
    }

    const offenders = scan().flatMap(({ file, hits }) =>
      schemaNameHits(hits).map((hit) => `${file}: ${hit}`),
    );
    expect(offenders).toEqual([]);
  });
});
