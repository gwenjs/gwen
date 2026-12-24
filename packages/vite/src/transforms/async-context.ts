/**
 * `gwen:async-context` wraps the body, each `await` and each `for await` of an inline async
 * handler passed to `onEnter`, `onExit`, `onPreload`, or `withAsyncContext`.
 * The callee is the import binding from `ctx.resolveCallee`.
 * A nested `await` in an await argument raises `VITE:TRANSFORM_UNSUPPORTED`.
 */

import type {
  ArrowFunctionExpression,
  AwaitExpression,
  CallExpression,
  ForOfStatement,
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
const LOOP_OPEN = "try { ";
const LOOP_CLOSE = " } finally { __resume(); }";
const RESUME = "__resume();";
const BOOTSTRAP = "@gwenjs/core/bootstrap";
const HELPER_IMPORT = `import { asyncContext as __asyncContext } from "${BOOTSTRAP}";\n`;
const EACH_IMPORT = `import { asyncEach as __each } from "${BOOTSTRAP}";\n`;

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

/** Whether `node` is a call of the helper `name`: this transform already wrote there. */
function isCallOf(node: Node, name: string): boolean {
  return (
    node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name
  );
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

/** The body edits go in between what opens the handler and what closes it. */
function pushBinding(
  edits: TransformEdit[],
  body: { type: string; start: number; end: number } | null,
  inner: readonly TransformEdit[],
): void {
  if (body === null) return;
  if (body.type === "BlockStatement") {
    edits.push({ kind: "insert", at: body.start + 1, text: OPEN }, ...inner);
    edits.push({ kind: "insert", at: body.end - 1, text: CLOSE });
    return;
  }
  edits.push({ kind: "insert", at: body.start, text: `{${OPEN} return ` }, ...inner);
  edits.push({ kind: "insert", at: body.end, text: `${CLOSE} }` });
}

function openLoop(edits: TransformEdit[], loop: ForOfStatement, at: number): void {
  const { right, body } = loop;
  edits.push({ kind: "insert", at, text: LOOP_OPEN });
  edits.push({ kind: "insert", at: right.start, text: "__each(" });
  if (body.type === "BlockStatement") {
    edits.push({ kind: "insert", at: body.start + 1, text: ` ${RESUME}` });
    return;
  }
  edits.push({ kind: "insert", at: body.start, text: `{ ${RESUME} ` });
}

function closeLoop(edits: TransformEdit[], { right, body, end }: ForOfStatement): void {
  edits.push({ kind: "insert", at: right.end, text: ", __leave)" });
  if (body.type !== "BlockStatement") edits.push({ kind: "insert", at: body.end, text: " }" });
  edits.push({ kind: "insert", at: end, text: LOOP_CLOSE });
}

/** The `for await` that `node` is or labels, unless the build already wrote it. */
function loopOf(node: Node): ForOfStatement | undefined {
  if (node.type === "LabeledStatement") return loopOf(node.body);
  if (node.type !== "ForOfStatement" || !node.await) return undefined;
  return isCallOf(node.right, "__each") ? undefined : node;
}

interface Rewritten {
  readonly awaits: number;
  readonly loops: number;
}

/**
 * Edits at one offset keep the order they are pushed in: a loop opens on `enter` and closes on
 * `leave`, so the texts of what it holds stay inside its own.
 */
function collect(
  handler: ArrowFunctionExpression | Function,
  edits: TransformEdit[],
  ctx: TransformContext,
): Rewritten {
  const loops = new Set<Node>();
  let awaits = 0;
  let awaitDepth = 0;
  walk(handler, {
    enter(this: WalkerThisContextEnter, node) {
      if (node !== handler && isFunctionOrClass(node)) {
        this.skip();
        return;
      }
      // The outermost label comes first: the `try` goes before it, so the labels stay on the loop.
      const loop = loopOf(node);
      if (loop !== undefined && !loops.has(loop)) {
        openLoop(edits, loop, node.start);
        loops.add(loop);
      }
      if (node.type !== "AwaitExpression") return;
      if (awaitDepth > 0) {
        ctx.raise(ViteErrorCodes.TRANSFORM_UNSUPPORTED, node, NESTED_WHAT, NESTED_HINT);
      }
      awaitDepth += 1;
      if (isCallOf(node.argument, "__wait")) return;
      pushAwait(edits, node);
      awaits += 1;
    },
    leave(node) {
      if (node.type === "ForOfStatement" && loops.has(node)) closeLoop(edits, node);
      if (node.type === "AwaitExpression") awaitDepth -= 1;
    },
  });
  return { awaits, loops: loops.size };
}

function instrument(
  handler: ArrowFunctionExpression | Function,
  edits: TransformEdit[],
  ctx: TransformContext,
): Rewritten {
  const inner: TransformEdit[] = [];
  const found = collect(handler, inner, ctx);
  if (found.awaits + found.loops > 0) pushBinding(edits, handler.body, inner);
  return found;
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

function helperBound(program: Program, name: string): boolean {
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    if (statement.source.value !== BOOTSTRAP) continue;
    for (const spec of statement.specifiers) {
      if (spec.local.name === name) return true;
    }
  }
  return false;
}

export const asyncContext: GwenSourceTransform = {
  name: "gwen:async-context",
  run(program, ctx) {
    const edits: TransformEdit[] = [];
    let awaits = 0;
    let loops = 0;
    walk(program, {
      enter(node) {
        if (node.type !== "CallExpression") return;
        if (!isAsyncCallee(node, ctx)) return;
        for (const argument of node.arguments) {
          if (!isAsyncHandler(argument)) continue;
          const found = instrument(argument, edits, ctx);
          awaits += found.awaits;
          loops += found.loops;
        }
      },
    });
    const at = helperAt(program);
    if (at === undefined) return edits;
    if (awaits + loops > 0 && !helperBound(program, "__asyncContext")) {
      edits.push({ kind: "insert", at, text: HELPER_IMPORT });
    }
    if (loops > 0 && !helperBound(program, "__each")) {
      edits.push({ kind: "insert", at, text: EACH_IMPORT });
    }
    return edits;
  },
};
