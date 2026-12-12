/**
 * The P5 allow list of `gwen:hoist-chunk-columns` lives in `hoist-allow-list.ts`. These tests read
 * the sources as text and as a syntax tree: the split is a pure move, so only the layout changes.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = join(packageRoot, "..", "..");
const transformsDir = join(packageRoot, "src", "transforms");
const TRANSFORMS_PREFIX = "packages/vite/src/transforms/";
const MOVED = [
  "Ident",
  "Env",
  "unwrap",
  "allowed",
  "chunkGetObject",
  "declarationOf",
  "isChunkRef",
] as const;

/** The text of a transform file, empty when the file does not exist yet. */
function read(file: string): string {
  const path = join(transformsDir, file);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
}

interface Declared {
  readonly name: string;
  readonly exported: boolean;
}

/** Every function, interface, type and variable declared at the top level of the module. */
function declared(source: ts.SourceFile): Declared[] {
  const found: Declared[] = [];
  for (const statement of source.statements) {
    const exported =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement)) &&
      statement.name
    ) {
      found.push({ name: statement.name.text, exported });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          found.push({ name: declaration.name.text, exported });
        }
      }
    }
  }
  return found;
}

interface ImportRow {
  readonly from: string;
  readonly names: string[];
  readonly typeOnly: boolean;
}

/** One row per import declaration with named bindings. */
function imports(source: ts.SourceFile): ImportRow[] {
  const rows: ImportRow[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    rows.push({
      from: statement.moduleSpecifier.text,
      names: bindings.elements.map((element) => element.name.text),
      typeOnly:
        statement.importClause?.isTypeOnly === true ||
        bindings.elements.every((element) => element.isTypeOnly),
    });
  }
  return rows;
}

describe("hoist-chunk-columns allow-list layout", () => {
  it("hoist-allow-list declares the allow list and exports its entry points", () => {
    const names = declared(parse("hoist-allow-list.ts"));

    expect(
      names
        .filter((entry) => entry.exported)
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(["Env", "allowed", "chunkGetObject", "declarationOf", "isChunkRef"]);
    expect(
      names.filter((entry) => !entry.exported && ["Ident", "unwrap"].includes(entry.name)),
    ).toEqual([
      { name: "Ident", exported: false },
      { name: "unwrap", exported: false },
    ]);
  });

  it("hoist-chunk-columns no longer declares the allow list and keeps its exports", () => {
    const names = declared(parse("hoist-chunk-columns.ts"));

    expect(
      names.map((entry) => entry.name).filter((name) => MOVED.some((m) => m === name)),
    ).toEqual([]);
    const exported = names.filter((entry) => entry.exported).map((entry) => entry.name);
    expect(exported).toContain("analyse");
    expect(exported).toContain("hoistChunkColumns");
  });

  it("the entry imports the allow list on one line per name and drops the Node and VariableDeclaration rows", () => {
    const rows = imports(parse("hoist-chunk-columns.ts"));

    const fromAllowList = rows.filter((row) => row.from === "./hoist-allow-list.js");
    expect(fromAllowList.map((row) => ({ names: row.names, typeOnly: row.typeOnly }))).toEqual([
      { names: ["Env"], typeOnly: true },
      { names: ["allowed"], typeOnly: false },
      { names: ["chunkGetObject"], typeOnly: false },
      { names: ["declarationOf"], typeOnly: false },
      { names: ["isChunkRef"], typeOnly: false },
    ]);
    const parser = rows.filter((row) => row.from === "oxc-parser").flatMap((row) => row.names);
    expect(parser.filter((name) => name === "Node" || name === "VariableDeclaration")).toEqual([]);
  });

  it("the baseline has no size row for hoist-chunk-columns", () => {
    const baseline: { entries: { rule: string; file: string }[] } = JSON.parse(
      readFileSync(join(repoRoot, "architecture", "baseline.json"), "utf8"),
    );

    const rows = baseline.entries.filter(
      (entry) =>
        entry.rule === "size:ts" && entry.file === `${TRANSFORMS_PREFIX}hoist-chunk-columns.ts`,
    );
    expect(rows).toEqual([]);
  });

  it("the ten doc cites keep their base line text in EN and FR", () => {
    /** The file and the line text of each cite of `build-pipeline.md` that targets the transform. */
    const expected = [
      [
        "hoist-chunk-columns.ts",
        "function freshName(taken: Set<string>, serial: Serial): string {",
      ],
      [
        "hoist-chunk-columns.ts",
        "/** Every `for...of` that is a direct statement of a frame callback of this factory. */",
      ],
      [
        "hoist-chunk-columns.ts",
        'if (loop.type === "ForOfStatement") sites.set(loop, { factory: body });',
      ],
      [
        "hoist-chunk-columns.ts",
        "/** The tuple of `const Q = useQuery([D1, ..., Dn])` as declarations, or null. */",
      ],
      [
        "hoist-chunk-columns.ts",
        "/** P3: every `C.get(...)` of the loop. `null` when one of them breaks the rule. */",
      ],
      ["hoist-allow-list.ts", "function allowed(env: Env, node: Node): boolean {"],
      [
        "hoist-chunk-columns.ts",
        "/** P6: a call that adds, removes or destroys moves rows, so the columns can go stale. */",
      ],
      [
        "hoist-chunk-columns.ts",
        "if (isStatementLevel(node) && ctx.isOptedOut(node)) found = true;",
      ],
      ["hoist-chunk-columns.ts", "if (guarded && ctx.isOptedOut(node)) {"],
      ["hoist-chunk-columns.ts", "if (guarded && ctx.isOptedOut(node)) {"],
    ];
    const cite = /packages\/vite\/src\/transforms\/(hoist-[a-z-]+\.ts):(\d+)/g;

    for (const page of ["docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"]) {
      const text = readFileSync(join(repoRoot, page), "utf8");
      const actual = [...text.matchAll(cite)].map((match) => {
        const file = match[1] ?? "";
        const line = Number(match[2]);
        const lines = read(file).split("\n");
        // The moved declaration gains `export`; the cite still lands on the same declaration.
        return [file, (lines[line - 1] ?? "").trim().replace(/^export /, "")];
      });
      expect(actual, page).toEqual(expected);
    }
  });
});
