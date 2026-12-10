/**
 * @file The four AST helpers of the query-warning walker, on `oxc-parser` only.
 * `@gwenjs/physics3d` does not import `@gwenjs/vite`, so the walker reads the parse result itself.
 */

import { parseSync } from "oxc-parser";
import type {
  ArrowFunctionExpression,
  CallExpression,
  Comment,
  Expression,
  Function as OxcFunction,
  ParseResult,
  Program,
  Statement,
} from "oxc-parser";
import { GwenError } from "@gwenjs/schema";

/**
 * Codes the query-warning helpers raise. The one code is the parse failure of the build pipeline,
 * kept as is: the moved walker test pins it. It belongs to `@gwenjs/vite` (`packages/vite/errors.table.json`)
 * and has its anchors in the errors pages. It is written here whole, in a codes map the repository
 * scan can see, until a table of its own records it.
 */
const QueryWarningErrorCodes = {
  TRANSFORM_PARSE_FAILED: "VITE:TRANSFORM_PARSE_FAILED",
} as const;

/**
 * Debt: `pathWithoutQuery`, `lineColumn`, `failParse`, `parseModule` and this hint copy
 * `packages/vite/src/pipeline/parse.ts`, because `@gwenjs/physics3d` does not import `@gwenjs/vite`.
 * A fix to the dialect, the error location or the hint must reach both copies until a package
 * both import holds one parse. That package and a table code for this failure are a later line.
 */
const PARSE_HINT = "Fix the syntax error; the GWEN build never skips a module it cannot parse.";

/** Path used for the dialect. A query is not part of the extension. */
function pathWithoutQuery(id: string): string {
  const queryAt = id.indexOf("?");
  return queryAt < 0 ? id : id.slice(0, queryAt);
}

/** 1-based line and 1-based column. A line break is `\n` only. */
function lineColumn(code: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  const end = offset < code.length ? offset : code.length;
  for (let index = 0; index < end; index += 1) {
    if (code.charCodeAt(index) === 10) {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

function failParse(id: string, code: string, offset: number, message: string): never {
  const place = lineColumn(code, offset);
  const error = new GwenError(
    QueryWarningErrorCodes.TRANSFORM_PARSE_FAILED,
    `${id}:${place.line}:${place.column} ${message}.`,
    {
      composable: "gwen",
      hint: __GWEN_DEV__ ? PARSE_HINT : undefined,
    },
  );
  // Vite's `generateCodeFrame` takes a 0-based column. The message keeps the 1-based one.
  throw Object.assign(error, { loc: { file: id, line: place.line, column: place.column - 1 } });
}

/**
 * Parse `code` in the dialect of the path with its query stripped.
 * The first parser error fails the build.
 *
 * @param id - Module id; the message keeps it whole.
 * @param code - Source text.
 * @returns The program and its comments.
 * @throws {GwenError} `VITE:TRANSFORM_PARSE_FAILED` on the first parser error.
 */
export function parseModule(id: string, code: string): { program: Program; comments: Comment[] } {
  let result: ParseResult;
  try {
    result = parseSync(pathWithoutQuery(id), code);
  } catch (caught) {
    failParse(id, code, 0, caught instanceof Error ? caught.message : "The parser threw.");
  }
  const first = result.errors[0];
  if (first !== undefined) {
    const label = first.labels[0];
    failParse(id, code, label === undefined ? 0 : label.start, first.message);
  }
  return { program: result.program, comments: result.comments };
}

/**
 * Check if an expression is a direct call to a function named `name`. Matches `foo(...)`, not `obj.foo(...)`.
 *
 * @param node - The expression node to check.
 * @param name - The expected callee identifier name.
 * @returns `true` when `node` is a call whose callee is the identifier `name`.
 */
export function isCallTo(node: Expression, name: string): boolean {
  if (node.type !== "CallExpression") return false;
  if (node.callee.type !== "Identifier") return false;
  return node.callee.name === name;
}

/**
 * Get the non-spread arguments of a call.
 *
 * @param node - The call expression node.
 * @returns The plain argument expressions (may be empty).
 */
export function getCallArgs(node: CallExpression): Expression[] {
  return node.arguments.filter((a): a is Expression => a.type !== "SpreadElement");
}

/**
 * Get the statements of a function's block body. A concise arrow body gives an empty array.
 *
 * @param fn - The function expression or arrow function expression.
 * @returns The statements of the body, directives left out.
 */
export function getFunctionBodyStatements(fn: OxcFunction | ArrowFunctionExpression): Statement[] {
  const { body } = fn;
  if (!body || body.type !== "BlockStatement") return [];
  // oxc sets `directive: null` on every ExpressionStatement. A real directive is the only
  // node whose `directive` field is a string.
  return body.body.filter((node): node is Statement => {
    if (!("directive" in node)) return true;
    return typeof node.directive !== "string";
  });
}
