/**
 * Writes the value of the build flags into one module that reads them:
 * `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true` becomes a constant the minifier folds.
 * Only free reads are replaced, found on the syntax tree: a string, a comment, a property name,
 * a type, an import, or a name the module binds itself (a parameter, a local `const`) is left alone.
 * `declare const __GWEN_X__: boolean` at the top of a module does not bind: it types the define.
 */
import MagicString from "magic-string";
import type { SourceMap } from "magic-string";
import type { Node } from "oxc-parser";
import { ScopeTracker, walk } from "../oxc/index.js";
import { isScriptModule, parseModule, pathWithoutQuery } from "../pipeline/parse.js";

/** True when `node` is a name in `parent` and not a read of a variable. */
function isNameOnly(node: Node, parent: Node | null): boolean {
  if (parent === null) return false;
  switch (parent.type) {
    case "MemberExpression":
      return parent.property === node && !parent.computed;
    case "Property":
      // A shorthand `{ X }` holds the key and the value in one name: no edit is safe.
      return parent.shorthand || (parent.key === node && !parent.computed);
    case "PropertyDefinition":
    case "MethodDefinition":
      return parent.key === node && !parent.computed;
    case "ImportSpecifier":
    case "ExportSpecifier":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
    case "TSTypeQuery":
    case "TSTypeReference":
    case "TSQualifiedName":
      return true;
    default:
      return false;
  }
}

/** Names an `import` binds. The tracker does not declare them. */
function importedNames(program: Node): Set<string> {
  const names = new Set<string>();
  walk(program, {
    enter(node) {
      if (node.type !== "ImportDeclaration") return;
      for (const specifier of node.specifiers) names.add(specifier.local.name);
    },
  });
  return names;
}

/** The module with each flag of `defines` replaced, or undefined when it reads none. */
export function flagEdits(
  id: string,
  code: string,
  defines: Readonly<Record<string, string>>,
): { code: string; map: SourceMap } | undefined {
  // A virtual module has no extension: it is plain JavaScript.
  const parseAs = isScriptModule(id) ? id : `${pathWithoutQuery(id)}.js`;
  const { program } = parseModule(parseAs, code);
  const output = new MagicString(code);
  const imported = importedNames(program);
  const scope = new ScopeTracker();
  let edits = 0;
  walk(program, {
    scopeTracker: scope,
    enter(node, parent) {
      if (node.type !== "Identifier") return;
      const value = defines[node.name];
      if (value === undefined || imported.has(node.name) || isNameOnly(node, parent)) return;
      // The module binds the name itself: a parameter, a local or a module `const`.
      // `declare const __GWEN_X__: boolean` only types the define, and its reads are the flag.
      const bound = scope.getDeclaration(node.name);
      if (bound !== null && !(bound.type === "Variable" && bound.variableNode.declare)) return;
      if (parent !== null && parent.type === "VariableDeclarator" && parent.id === node) return;
      output.overwrite(node.start, node.end, value);
      edits += 1;
    },
  });
  if (edits === 0) return undefined;
  return { code: output.toString(), map: output.generateMap({ hires: true, source: id }) };
}
