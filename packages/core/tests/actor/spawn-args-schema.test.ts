/**
 * The arguments of `spawn` and `acquire`, and the setter of a prefab `init`, are contracts: each is
 * declared once, in `@gwenjs/schema`.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const CONTRACTS = "packages/schema/src/prefab-contracts.ts";
const SCHEMA_ENTRY = "packages/schema/src/index.ts";
const ACTOR_ENTRY = "packages/core/src/actor/index.ts";

/** Every `.ts` file under `packages/<name>/src`, from the repository root. */
function sourceFiles(): string[] {
  const files: string[] = [];
  for (const name of readdirSync(path.join(root, "packages"))) {
    const src = path.join("packages", name, "src");
    if (!existsSync(path.join(root, src))) continue;
    for (const entry of readdirSync(path.join(root, src), { recursive: true, encoding: "utf8" })) {
      if (/\.tsx?$/.test(entry)) files.push(path.join(src, entry).split(path.sep).join("/"));
    }
  }
  return files.sort();
}

/** The type aliases and interfaces named `name` in the package sources. */
function declarationsOf(name: string): { file: string; internal: boolean }[] {
  const found: { file: string; internal: boolean }[] = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(path.join(root, file), "utf8");
    if (!text.includes(name)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (
        (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
        node.name.text === name
      ) {
        const internal = ts.getJSDocTags(node).some((tag) => tag.tagName.text === "internal");
        found.push({ file, internal });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** The files that declare what each entry exports as `name`, through every re-export. */
function declarationFilesOf(name: string, entries: readonly string[]): string[][] {
  const program = ts.createProgram(
    entries.map((entry) => path.join(root, entry)),
    {
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      baseUrl: root,
      paths: { "@gwenjs/schema": [SCHEMA_ENTRY] },
      ignoreDeprecations: "6.0",
      types: [],
    },
  );
  const checker = program.getTypeChecker();
  return entries.map((entry) => {
    const source = program.getSourceFile(path.join(root, entry));
    const module = source && checker.getSymbolAtLocation(source);
    const exported = module
      ? checker.getExportsOfModule(module).find((symbol) => symbol.name === name)
      : undefined;
    if (exported === undefined) return [];
    const target =
      exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    return (target.declarations ?? []).map((declaration) =>
      path.relative(root, declaration.getSourceFile().fileName).split(path.sep).join("/"),
    );
  });
}

describe("spawn contract types", () => {
  it("SpawnArgs is one type on the schema entry and on core actor", { timeout: 60_000 }, () => {
    const [schema, actor] = declarationFilesOf("SpawnArgs", [SCHEMA_ENTRY, ACTOR_ENTRY]);
    expect({ schema, actor }).toEqual({ schema: [CONTRACTS], actor: [CONTRACTS] });
  });

  it("RuntimeSetter has one definition and it is in schema", () => {
    expect(declarationsOf("RuntimeSetter").map((found) => found.file)).toEqual([CONTRACTS]);
    expect(existsSync(path.join(root, "packages/core/src/actor/runtime/prefab-types.ts"))).toBe(
      false,
    );
  });

  it("Bare and IsBare are each defined once in schema", () => {
    for (const name of ["Bare", "IsBare"]) {
      expect(declarationsOf(name), name).toEqual([{ file: CONTRACTS, internal: true }]);
    }
  });

  it("both schema pages list SpawnArgs as a prefab spawn name", () => {
    const rows = [
      { file: "docs/api/schema.md", label: "| prefab spawn |" },
      { file: "docs/fr/api/schema.md", label: "| spawn de prefab |" },
    ];
    for (const { file, label } of rows) {
      const row = readFileSync(path.join(root, file), "utf8")
        .split("\n")
        .find((line) => line.startsWith(label));
      expect(row, `${file}: the ${label} row`).toContain("`SpawnArgs`");
    }
  });
});
