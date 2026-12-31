/**
 * `gwen:async-context` wraps the body, each `await`, `for await` and `await using` of an inline
 * async handler passed to `onEnter`, `onExit`, `onPreload`, `withAsyncContext` (imports, by
 * `ctx.resolveCallee`) or the `onEnter` of a scene factory argument (`scene-self.ts`).
 */

import type {
  ArrowFunctionExpression,
  AwaitExpression,
  CallExpression,
  ForOfStatement,
  ForStatement,
  Function,
  Node,
  Program,
  VariableDeclaration,
  VariableDeclarator,
} from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { ASYNC_CONTEXT, ASYNC_EACH } from "../pipeline/built-imports.js";
import { sceneSelf } from "./scene-self.js";
import type { GwenSourceTransform, TransformContext, TransformEdit } from "../pipeline/types.js";

const PREFIX = "__resume(await __wait(()=>";
const SUFFIX = "))";
const OPEN = " const [__wait, __resume, __leave] = __asyncContext(); try {";
const CLOSE = " } finally { __leave(); }";
const LOOP_OPEN = "try { ";
const LOOP_CLOSE = " } finally { __resume(); }";
const RESUME = "__resume();";
// Released first, it ends the part. The key is the one a lowered `await using` reads.
const LEAVE = '{ [Symbol.asyncDispose ?? Symbol.for("Symbol.asyncDispose")]: __leave }';
const HELPER_IMPORT = `import { ${ASYNC_CONTEXT.name} as __asyncContext } from "${ASYNC_CONTEXT.module}";\n`;
const EACH_IMPORT = `import { ${ASYNC_EACH.name} as __each } from "${ASYNC_EACH.module}";\n`;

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

function isClass(node: Node): boolean {
  return node.type === "ClassDeclaration" || node.type === "ClassExpression";
}

function isNamed(node: Node, name: string): boolean {
  return node.type === "Identifier" && node.name === name;
}

/** Whether `node` is a call of the helper `name`: this transform already wrote there. */
function isCallOf(node: Node, name: string): boolean {
  return node.type === "CallExpression" && isNamed(node.callee, name);
}

/** Whether an `await` of the handler itself is under `node`: it cannot move in a thunk. */
function holdsAwait(node: Node): boolean {
  let found = false;
  walk(node, {
    enter(this: WalkerThisContextEnter, child) {
      if (child.type === "AwaitExpression") found = true;
      if (found || (isFunctionOrClass(child) && !isClass(child))) this.skip();
    },
  });
  return found;
}

function pushAwait(edits: TransformEdit[], node: AwaitExpression): void {
  // The handler evaluates such an argument, then hands the value to `__wait`.
  if (holdsAwait(node.argument)) {
    const text = `__resume(await __wait(((it) => () => it)(`;
    edits.push({ kind: "overwrite", start: node.start, end: node.argument.start, text });
    edits.push({ kind: "insert", at: node.argument.end, text: `)${SUFFIX}` });
    return;
  }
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

/**
 * The resource this transform writes: its presence says it already wrote there. A resource of the
 * user may be named the same way, so the `__leave` it holds is what tells.
 */
function isLeave({ id, init }: VariableDeclarator): boolean {
  if (id.type !== "Identifier" || !id.name.startsWith("__end")) return false;
  if (init?.type !== "ObjectExpression") return false;
  return init.properties.some((held) => held.type === "Property" && isNamed(held.value, "__leave"));
}

/** An `await using` this transform has not written in yet. */
function isUsing(node: Node | null): node is VariableDeclaration {
  if (node?.type !== "VariableDeclaration" || node.kind !== "await using") return false;
  return !node.declarations.some(isLeave);
}

type Loop = ForOfStatement | ForStatement;

function openLoop(edits: TransformEdit[], loop: Loop, at: number, leave: () => string): void {
  edits.push({ kind: "insert", at, text: LOOP_OPEN });
  // A `for (;;)` keeps the context through its turns: only its end releases.
  if (loop.type === "ForStatement") return;
  const { left, right, body } = loop;
  if (loop.await) edits.push({ kind: "insert", at: right.start, text: "__each(" });
  if (isUsing(left)) {
    // Bound in the body, it is released inside the turn: the next pull, or close, has the context.
    for (const { id } of left.declarations) {
      if (id.type !== "Identifier") continue;
      const turn = `{ ${RESUME} try { await using ${id.name} = __item, ${leave()}; `;
      edits.push({ kind: "overwrite", start: left.start, end: left.end, text: "const __item" });
      edits.push({ kind: "insert", at: body.start, text: turn });
    }
    return;
  }
  if (body.type === "BlockStatement") {
    edits.push({ kind: "insert", at: body.start + 1, text: ` ${RESUME}` });
    return;
  }
  edits.push({ kind: "insert", at: body.start, text: `{ ${RESUME} ` });
}

function closeLoop(edits: TransformEdit[], loop: Loop): void {
  if (loop.type === "ForOfStatement") {
    const { left, right, body } = loop;
    if (loop.await) edits.push({ kind: "insert", at: right.end, text: ", __leave)" });
    const turn = isUsing(left) ? `${LOOP_CLOSE} }` : body.type !== "BlockStatement" && " }";
    if (turn) edits.push({ kind: "insert", at: body.end, text: turn });
  }
  edits.push({ kind: "insert", at: loop.end, text: LOOP_CLOSE });
}

/** The loop that `node` is or labels, when the context must come back in it or after it. */
function loopOf(node: Node): Loop | undefined {
  if (node.type === "LabeledStatement") return loopOf(node.body);
  if (node.type === "ForStatement") return isUsing(node.init) ? node : undefined;
  if (node.type !== "ForOfStatement") return undefined;
  if (node.await) return isCallOf(node.right, "__each") ? undefined : node;
  return isUsing(node.left) ? node : undefined;
}

/** `loops` counts the `for await`, which need `__each`. `awaits` counts all the rest. */
interface Rewritten {
  readonly awaits: number;
  readonly loops: number;
}

/**
 * Edits at one offset keep the order they are pushed in: a loop or a block opens on `enter` and
 * closes on `leave`, so the texts of what it holds stay inside its own.
 */
function collect(
  handler: ArrowFunctionExpression | Function,
  edits: TransformEdit[],
  typed: boolean,
): Rewritten {
  const loops = new Set<Node>();
  let awaits = 0;
  let forAwaits = 0;
  let awaitDepth = 0;
  let ends = 0;
  const leave = (): string => `__end${(ends += 1)} = ${LEAVE}`;
  // The body of the handler needs no `try`: the handler ends where it does.
  const isUsingBlock = (node: Node): boolean =>
    node.type === "BlockStatement" && node !== handler.body && node.body.some(isUsing);
  walk(handler, {
    enter(this: WalkerThisContextEnter, node) {
      // `extends` and computed keys are the handler's: walked when typed, or in an `await`.
      const head = isClass(node) && (typed || awaitDepth > 0);
      if (node !== handler && isFunctionOrClass(node) && !head) {
        this.skip();
        return;
      }
      // The outermost label comes first: the `try` goes before it, so the labels stay on the loop.
      const loop = loopOf(node);
      if (loop !== undefined && !loops.has(loop)) {
        openLoop(edits, loop, node.start, leave);
        loops.add(loop);
        if (loop.type === "ForOfStatement" && loop.await) forAwaits += 1;
        else awaits += 1;
      }
      if (isUsingBlock(node)) edits.push({ kind: "insert", at: node.start + 1, text: " try {" });
      if (node.type !== "AwaitExpression") return;
      awaitDepth += 1;
      if (isCallOf(node.argument, "__wait")) return;
      pushAwait(edits, node);
      awaits += 1;
    },
    leave(node) {
      // A leave after each resource: a later initializer that throws still leaves the others.
      for (const { init, end } of isUsing(node) ? node.declarations : []) {
        if (init !== null) edits.push({ kind: "insert", at: end, text: `, ${leave()}` });
      }
      if (isUsingBlock(node)) edits.push({ kind: "insert", at: node.end - 1, text: LOOP_CLOSE });
      if ((node.type === "ForOfStatement" || node.type === "ForStatement") && loops.has(node)) {
        closeLoop(edits, node);
      }
      if (node.type === "AwaitExpression") awaitDepth -= 1;
    },
  });
  return { awaits: awaits + ends, loops: forAwaits };
}

function instrument(
  handler: ArrowFunctionExpression | Function,
  edits: TransformEdit[],
  typed: boolean,
): Rewritten {
  const inner: TransformEdit[] = [];
  const found = collect(handler, inner, typed);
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

function helperBound(program: Program, name: string, module: string): boolean {
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    if (statement.source.value !== module) continue;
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
    const isSelfEnter = sceneSelf(program, ctx);
    let awaits = 0;
    let loops = 0;
    walk(program, {
      enter(node) {
        if (node.type !== "CallExpression") return;
        const typed = node.arguments.some(isAsyncHandler) && isSelfEnter(node);
        if (!typed && !isAsyncCallee(node, ctx)) return;
        for (const argument of node.arguments) {
          if (!isAsyncHandler(argument)) continue;
          const found = instrument(argument, edits, typed);
          awaits += found.awaits;
          loops += found.loops;
        }
      },
    });
    const at = helperAt(program);
    if (at === undefined) return edits;
    if (awaits + loops > 0 && !helperBound(program, "__asyncContext", ASYNC_CONTEXT.module)) {
      edits.push({ kind: "insert", at, text: HELPER_IMPORT });
    }
    if (loops > 0 && !helperBound(program, "__each", ASYNC_EACH.module)) {
      edits.push({ kind: "insert", at, text: EACH_IMPORT });
    }
    return edits;
  },
};
