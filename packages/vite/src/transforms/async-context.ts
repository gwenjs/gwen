/**
 * `gwen:async-context` wraps the body and each `await` of an inline async handler
 * passed to `onEnter`, `onExit`, `onPreload`, or `withAsyncContext`.
 * The callee is the import binding from `ctx.resolveCallee`.
 * A nested `await` in an await argument raises `VITE:TRANSFORM_UNSUPPORTED`.
 */

import type {
  ArrowFunctionExpression,
  AwaitExpression,
  CallExpression,
  Function,
  Node,
  Program,
} from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { ViteErrorCodes } from "../errors.generated.js";
import type { GwenSourceTransform, TransformContext, TransformEdit } from "../pipeline/types.js";

const PREFIX = "__resume(await __wait(()=>";
const SUFFIX = "))";
const OPEN = " const [__wait, __resume, __leave] = __asyncContext(); try {";
const CLOSE = " } finally { __leave(); }";
const HELPER_IMPORT = 'import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";\n';

const NESTED_WHAT = "Nested await inside an await argument.";
const NESTED_HINT = "Assign the inner await to a const first.";

function isAsyncCallee(call: CallExpression, ctx: TransformContext): boolean {
  const bound = ctx.resolveCallee(call);
  return (
    bound === "onEnter" ||
    bound === "onExit" ||
    bound === "withAsyncContext" ||
    bound === "onPreload"
  );
}

function isAsyncHandler(node: Node): node is ArrowFunctionExpression | Function {
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
    return node.async === true;
  }
  return false;
}

function isFunctionOrClass(node: Node): boolean {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "ClassDeclaration" ||
    node.type === "ClassExpression"
  );
}

/** An `await` this transform already wrote. */
function isRewritten({ argument }: AwaitExpression): boolean {
  return (
    argument.type === "CallExpression" &&
    argument.callee.type === "Identifier" &&
    argument.callee.name === "__wait"
  );
}

function collectAwaits(
  handler: ArrowFunctionExpression | Function,
  ctx: TransformContext,
): AwaitExpression[] {
  const found: AwaitExpression[] = [];
  let awaitDepth = 0;
  walk(handler, {
    enter(this: WalkerThisContextEnter, node) {
      if (node !== handler && isFunctionOrClass(node)) {
        this.skip();
        return;
      }
      if (node.type !== "AwaitExpression") return;
      if (awaitDepth > 0) {
        ctx.raise(ViteErrorCodes.TRANSFORM_UNSUPPORTED, node, NESTED_WHAT, NESTED_HINT);
      }
      awaitDepth += 1;
      if (!isRewritten(node)) found.push(node);
    },
    leave(node) {
      if (node.type === "AwaitExpression") awaitDepth -= 1;
    },
  });
  return found;
}

function pushAwait(edits: TransformEdit[], node: AwaitExpression): void {
  const objectLiteral = node.argument.type === "ObjectExpression";
  edits.push({
    kind: "overwrite",
    start: node.start,
    end: node.argument.start,
    text: objectLiteral ? `${PREFIX}(` : PREFIX,
  });
  edits.push({
    kind: "insert",
    at: node.argument.end,
    text: objectLiteral ? `)${SUFFIX}` : SUFFIX,
  });
}

function pushBinding(
  edits: TransformEdit[],
  body: { type: string; start: number; end: number } | null,
): void {
  if (body === null) return;
  if (body.type === "BlockStatement") {
    edits.push({ kind: "insert", at: body.start + 1, text: OPEN });
    edits.push({ kind: "insert", at: body.end - 1, text: CLOSE });
    return;
  }
  edits.push({ kind: "insert", at: body.start, text: `{${OPEN} return ` });
  edits.push({ kind: "insert", at: body.end, text: `${CLOSE} }` });
}

function instrument(
  handler: ArrowFunctionExpression | Function,
  edits: TransformEdit[],
  ctx: TransformContext,
): number {
  const found = collectAwaits(handler, ctx);
  for (const item of found) {
    pushAwait(edits, item);
  }
  if (found.length > 0) pushBinding(edits, handler.body);
  return found.length;
}

function isDirective(statement: Program["body"][number]): boolean {
  return statement.type === "ExpressionStatement" && typeof statement.directive === "string";
}

function helperAt(program: Program): number | undefined {
  for (const statement of program.body) {
    if (isDirective(statement)) continue;
    return statement.start;
  }
  return undefined;
}

function helperBound(program: Program): boolean {
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    if (statement.source.value !== "@gwenjs/core/bootstrap") continue;
    for (const spec of statement.specifiers) {
      if (spec.local.name === "__asyncContext") return true;
    }
  }
  return false;
}

export const asyncContext: GwenSourceTransform = {
  name: "gwen:async-context",
  run(program, ctx) {
    const edits: TransformEdit[] = [];
    let rewritten = 0;
    walk(program, {
      enter(node) {
        if (node.type !== "CallExpression") return;
        if (!isAsyncCallee(node, ctx)) return;
        for (const argument of node.arguments) {
          if (!isAsyncHandler(argument)) continue;
          rewritten += instrument(argument, edits, ctx);
        }
      },
    });
    if (rewritten > 0 && helperBound(program) === false) {
      const at = helperAt(program);
      if (at !== undefined) {
        edits.push({ kind: "insert", at, text: HELPER_IMPORT });
      }
    }
    return edits;
  },
};
