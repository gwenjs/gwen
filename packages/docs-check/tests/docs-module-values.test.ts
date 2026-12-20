import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The pages in scope of the module value docs: EN pages only, `docs/fr` is not touched. */
const KIT_PAGES = readdirSync(path.join(root, "docs/kit"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => `docs/kit/${name}`);
const FILES = [
  ...KIT_PAGES,
  "docs/advanced/debug-mode.md",
  "docs/api/app.md",
  "docs/api/physics3d.md",
  "docs/api/vite.md",
  "docs/essentials/engine.md",
  "docs/guide/project-structure.md",
  "docs/physics/physics2d-composables.md",
  "docs/physics/physics3d-composables.md",
  "docs/rendering/screen.md",
  "docs/rendering/viewports.md",
  "packages/app/README.md",
  "packages/schema/README.md",
].sort();

/** The `./module` of these packages lives in another repo: no snapshot is here to read. */
const OUT_OF_REPO_MODULES = new Set(["@gwenjs/camera2d", "@gwenjs/renderer-html"]);

/** A fictional package of an example page: it has no snapshot and no real module. */
const FICTIONAL_MODULES = new Set(["@gwenjs/renderer-mytech"]);

/** The `configKey` of the modules the docs used to teach as a top-level section of the config. */
const CONFIG_KEYS = new Set([
  "physics2d",
  "physics3d",
  "myModule",
  "score",
  "input",
  "rendererMytech",
  "gameFramework",
]);

function read(file: string): string {
  return readFileSync(path.join(root, file), "utf8");
}

function fencesOf(file: string): Fence[] {
  return extractFences(read(file), file);
}

function parse(fence: Fence): ts.SourceFile {
  return ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
}

function stringValue(node: ts.Expression): string | undefined {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : undefined;
}

/** The name of a property key, `undefined` for a computed key. */
function keyName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

/** The directory name and the `./module` export values of each package of the repo, by name. */
function repoModuleValues(): Map<string, readonly string[] | undefined> {
  const found = new Map<string, readonly string[] | undefined>();
  for (const entry of readdirSync(path.join(root, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(root, "packages", entry.name, "package.json");
    let name: unknown;
    try {
      name = JSON.parse(readFileSync(manifestPath, "utf8")).name;
    } catch {
      continue;
    }
    if (typeof name !== "string") continue;
    let values: readonly string[] | undefined;
    try {
      const snapshot = JSON.parse(
        readFileSync(path.join(root, "packages", entry.name, "public-api.snap.json"), "utf8"),
      );
      const list = snapshot["./module"]?.values;
      values = Array.isArray(list) ? list.filter((v) => typeof v === "string") : undefined;
    } catch {
      values = undefined;
    }
    found.set(name, values);
  }
  return found;
}

/** `import x from "<pkg>/module"` bindings of a fence: local name to package name. */
function defaultModuleImports(source: ts.SourceFile): Map<string, string> {
  const imports = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    const specifier = statement.moduleSpecifier.text;
    if (!clause || clause.isTypeOnly || !clause.name || !specifier.endsWith("/module")) continue;
    imports.set(clause.name.text, specifier.slice(0, -"/module".length));
  }
  return imports;
}

/** Every array literal that is the value of a `modules` key in a fence. */
function moduleArrays(source: ts.SourceFile): ts.ArrayLiteralExpression[] {
  const arrays: ts.ArrayLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      keyName(node.name) === "modules" &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      arrays.push(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return arrays;
}

/** The identifier an entry names: the callee of a call, or the entry itself. */
function entryIdentifier(entry: ts.Expression): string | undefined {
  if (ts.isIdentifier(entry)) return entry.text;
  if (ts.isCallExpression(entry) && ts.isIdentifier(entry.expression)) return entry.expression.text;
  return undefined;
}

/** The top-level keys of the first argument of each `defineConfig(...)` call of a fence. */
function configKeys(source: ts.SourceFile): string[] {
  const keys: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineConfig"
    ) {
      const first = node.arguments[0];
      if (first && ts.isObjectLiteralExpression(first)) {
        for (const member of first.properties) {
          const name = member.name ? keyName(member.name) : undefined;
          if (name !== undefined) keys.push(name);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return keys;
}

/** A markdown text on one line: runs of white space collapse to one space. */
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("module values in the docs", () => {
  it("every modules entry is a default-imported module call from a real module export", () => {
    const modules = repoModuleValues();
    const problems: string[] = [];
    let entries = 0;
    for (const file of FILES) {
      for (const fence of fencesOf(file)) {
        const source = parse(fence);
        const imports = defaultModuleImports(source);
        for (const array of moduleArrays(source)) {
          for (const entry of array.elements) {
            entries += 1;
            const where = `${file}:${fence.line} ${entry.getText(source)}`;
            const local = entryIdentifier(entry);
            if (stringValue(entry) !== undefined || local === undefined) {
              problems.push(`${where}: not a call or an identifier`);
              continue;
            }
            const pkg = imports.get(local);
            if (pkg === undefined) {
              problems.push(`${where}: ${local} is not default-imported from <pkg>/module`);
              continue;
            }
            if (pkg.startsWith("@my-scope/")) continue;
            if (OUT_OF_REPO_MODULES.has(pkg) || FICTIONAL_MODULES.has(pkg)) continue;
            const values = modules.get(pkg);
            if (!values?.includes("default")) {
              problems.push(`${where}: ${pkg}/module has no default export in its snapshot`);
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(entries).toBeGreaterThan(0);
  });

  it("no config fence keeps a module option section next to modules", () => {
    const hits: string[] = [];
    for (const file of FILES) {
      for (const fence of fencesOf(file)) {
        for (const key of configKeys(parse(fence))) {
          if (CONFIG_KEYS.has(key)) hits.push(`${file}:${fence.line} ${key}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("no scoped page mentions GwenModuleOptions outside the generated Types lines", () => {
    const hits: string[] = [];
    for (const file of FILES) {
      read(file)
        .split("\n")
        .forEach((line, index) => {
          if (!line.includes("GwenModuleOptions")) return;
          if (file.endsWith("README.md") && line.startsWith("Types: ")) return;
          hits.push(`${file}:${index + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("module author pages teach options declared by defineGwenModule and passed in the call", () => {
    for (const file of ["docs/kit/custom-module.md", "docs/guide/project-structure.md"]) {
      const text = flat(read(file));
      expect(
        text.includes("`defineGwenModule<Options>` declares the options"),
        `${file} says defineGwenModule<Options> declares the options`,
      ).toBe(true);
      expect(
        text.includes("the user passes them in the module call"),
        `${file} says the user passes them in the module call`,
      ).toBe(true);
    }
    for (const file of [
      "docs/kit/custom-module.md",
      "docs/kit/custom-plugin.md",
      "docs/guide/project-structure.md",
    ]) {
      const provides = fencesOf(file).filter(
        (fence) =>
          /declare module ['"]@gwenjs\/schema['"]/.test(fence.code) &&
          fence.code.includes("interface GwenProvides"),
      );
      expect(provides.length, `${file} keeps a GwenProvides augmentation`).toBeGreaterThan(0);
    }
  });

  it("the app page names the module call as the modules entry", () => {
    const lines = read("docs/api/app.md").split("\n");
    const row = lines.find((line) => line.startsWith("| `modules` |")) ?? "";
    expect(row.includes("module call"), "modules row names a module call").toBe(true);
    expect(row.includes("`GwenModuleEntry[]`"), "modules row type is the entry type").toBe(true);
    expect(/package name/i.test(row), "modules row teaches a package name").toBe(false);
    const block = lines.filter((line) => /^\s*modules: /.test(line) && line.includes("string"));
    expect(block, "no type block types modules as strings").toEqual([]);
    const loading = lines.find((line) => line.startsWith("Loading has two phases.")) ?? "";
    expect(loading.includes("module call"), "loading text names the module call").toBe(true);
    expect(/package-name string/i.test(loading), "loading text teaches a package-name string").toBe(
      false,
    );
  });
});
