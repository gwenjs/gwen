/**
 * Writes the value of the build flags into one module that reads them:
 * `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true` becomes a constant the minifier folds.
 * Only identifiers are replaced, found on the syntax tree: a string or a comment is left alone.
 */
import MagicString from "magic-string";
import type { SourceMap } from "magic-string";
import { walk } from "../oxc/index.js";
import { isScriptModule, parseModule, pathWithoutQuery } from "../pipeline/parse.js";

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
  let edits = 0;
  walk(program, {
    enter(node, parent) {
      if (node.type !== "Identifier") return;
      const value = defines[node.name];
      if (value === undefined) return;
      // `declare const __GWEN_X__: boolean` in a TypeScript source: a declaration, not a read.
      if (parent !== null && parent.type === "VariableDeclarator" && parent.id === node) return;
      output.overwrite(node.start, node.end, value);
      edits += 1;
    },
  });
  if (edits === 0) return undefined;
  return { code: output.toString(), map: output.generateMap({ hires: true, source: id }) };
}
