/**
 * The one scan rule: a `defineScene` imported from `@gwenjs/core/scene` and called turns `scenes`
 * on. The rule reads the syntax tree: a local `defineScene`, one imported from another package,
 * a shadowed name, or an import that is never called are not uses. An aliased import is.
 */
import { ScopeTracker, walk } from "../oxc/index.js";
import { buildImportTable } from "../pipeline/import-table.js";
import { isScriptModule, lineColumn, parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import type { FeatureUse } from "./names.js";

const SCENE_ENTRY = "@gwenjs/core/scene";
const DEFINE_SCENE = "defineScene";

/** The uses of the optional features in one module. `id` is the module id, a query allowed. */
export function featureUsesIn(code: string, id: string): FeatureUse[] {
  if (!isScriptModule(id) || !code.includes(DEFINE_SCENE)) return [];
  const { program } = parseModule(id, code);
  const imports = buildImportTable(program);
  const scope = new ScopeTracker();
  const uses: FeatureUse[] = [];
  walk(program, {
    scopeTracker: scope,
    enter(node) {
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const name = node.callee.name;
      const bound = imports.get(name);
      if (bound === undefined || bound.source !== SCENE_ENTRY || bound.imported !== DEFINE_SCENE) {
        return;
      }
      // A parameter or a local that hides the import is not the import.
      if (scope.getDeclaration(name)?.type !== "Import") return;
      uses.push({
        feature: "scenes",
        what: "`defineScene()` imported from @gwenjs/core/scene",
        file: pathWithoutQuery(id),
        line: lineColumn(code, node.start).line,
        doubt: false,
      });
    },
  });
  return uses;
}

/** The modules `code` imports or re-exports, and the literal targets of its `import()`. */
export function importSourcesOf(code: string, id: string): string[] {
  // A virtual module has no extension: it is plain JavaScript.
  const { program } = parseModule(isScriptModule(id) ? id : `${pathWithoutQuery(id)}.js`, code);
  const sources = new Set<string>();
  walk(program, {
    enter(node) {
      if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") {
        sources.add(node.source.value);
      } else if (node.type === "ExportNamedDeclaration" && node.source !== null) {
        sources.add(node.source.value);
      } else if (node.type === "ImportExpression" && node.source.type === "Literal") {
        if (typeof node.source.value === "string") sources.add(node.source.value);
      }
    },
  });
  return [...sources];
}
