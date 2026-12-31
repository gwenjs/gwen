/**
 * Every value use of `__GWEN_DEV__` in a published package becomes a guard that asks at run time.
 * A literal would freeze the dev checks of the package, a bare name is a `ReferenceError` outside
 * of a GWEN build.
 */

import MagicString from "magic-string";
import type { Node, Program } from "oxc-parser";
import type { Plugin } from "vite";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { isScriptModule, parseModule } from "../pipeline/parse.js";

const FLAG = "__GWEN_DEV__";

/** The guard of the package builds of GWEN (`scripts/lib-dev-guard.ts`): `dev-strip.ts` reads it. */
const GUARD = `(typeof ${FLAG} !== "undefined" ? ${FLAG} : (globalThis.process?.env?.NODE_ENV !== "production"))`;

/** `typeof __GWEN_DEV__ !== "undefined"`, or its minified form `typeof __GWEN_DEV__ < "u"`. */
function isDefinedTest(node: Node): boolean {
  if (node.type === "ParenthesizedExpression") return isDefinedTest(node.expression);
  if (node.type !== "BinaryExpression") return false;
  const { left, operator, right } = node;
  if (left.type !== "UnaryExpression" || left.operator !== "typeof") return false;
  if (left.argument.type !== "Identifier" || left.argument.name !== FLAG) return false;
  if (right.type !== "Literal") return false;
  return operator === "!==" ? right.value === "undefined" : operator === "<" && right.value === "u";
}

/** What a `typeof` test already guards. */
function guardedPart(node: Node): Node | undefined {
  if (node.type === "ConditionalExpression") {
    return isDefinedTest(node.test) ? node.consequent : undefined;
  }
  if (node.type !== "LogicalExpression" || node.operator !== "&&") return undefined;
  return isDefinedTest(node.left) ? node.right : undefined;
}

/** A name that is not a read of the flag: a key, a member, a declaration. */
function isName(node: Node, parent: Node | null): boolean {
  if (parent === null) return false;
  if (parent.type === "VariableDeclarator") return parent.id === node;
  if (parent.type === "MemberExpression") return parent.property === node && !parent.computed;
  if (parent.type === "Property" || parent.type === "PropertyDefinition") {
    return parent.key === node && !parent.computed;
  }
  return parent.type === "MethodDefinition" || parent.type === "TSPropertySignature";
}

/** Statements of these can take a `;` in front. */
function isStatementList(node: Node | null): boolean {
  return node?.type === "Program" || node?.type === "BlockStatement" || node?.type === "SwitchCase";
}

function guardEdits(program: Program, code: MagicString): void {
  /** Where the statements of a list start: a `(` there would call the line before. */
  const starts = new Set<number>();
  const guarded = new Set<Node>();
  walk(program, {
    enter(this: WalkerThisContextEnter, node, parent) {
      // A type holds no value use.
      if (guarded.has(node) || node.type === "TSTypeQuery") {
        this.skip();
        return;
      }
      const part = guardedPart(node);
      if (part !== undefined) guarded.add(part);
      if (node.type === "ExpressionStatement" && isStatementList(parent)) starts.add(node.start);
      if (node.type !== "Identifier" || node.name !== FLAG || isName(node, parent)) return;
      if (parent?.type === "UnaryExpression" && parent.operator === "typeof") return;
      const key = parent?.type === "Property" && parent.shorthand ? `${FLAG}: ` : "";
      const semicolon = starts.has(node.start) ? ";" : "";
      code.overwrite(node.start, node.end, `${semicolon}${key}${GUARD}`);
    },
  });
}

/** Runs after the units: the `__GWEN_DEV__` that a unit writes gets the guard too. */
export function libDevGuardPlugin(): Plugin {
  return {
    name: "gwen:lib-dev-guard",
    enforce: "pre",
    transform(code, id) {
      if (id.startsWith("\0") || id.includes("/node_modules/") || !isScriptModule(id)) return null;
      if (!code.includes(FLAG)) return null;
      const edited = new MagicString(code);
      guardEdits(parseModule(id, code).program, edited);
      if (!edited.hasChanged()) return null;
      return {
        code: edited.toString(),
        map: edited.generateMap({ hires: true, source: id, includeContent: true }),
      };
    },
  };
}
