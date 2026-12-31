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
} from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { ASYNC_CONTEXT, ASYNC_EACH, BUILT_IMPORTS } from "../pipeline/built-imports.js";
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
/** The helpers a written handler calls, today or in an older build. `asyncEach` wraps one loop. */
const OPENERS = BUILT_IMPORTS.filter(({ name }) => name !== ASYNC_EACH.name);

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

/**
 * The local names of the helpers a written handler calls. A build of a package drops the alias
 * this transform gives them, so they are read from the import.
 */
function openers(program: Program): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration") continue;
    for (const spec of statement.specifiers) {
      if (spec.type !== "ImportSpecifier" || spec.imported.type !== "Identifier") continue;
      const { name } = spec.imported;
      const opens = OPENERS.some(
        (helper) => helper.name === name && helper.module === statement.source.value,
      );
      if (opens) names.add(spec.local.name);
    }
  }
  return names;
}

/**
 * Whether this transform, or an older build of it, already wrote `handler`: the handler itself
 * calls one of `helpers`. A second pass leaves all of it, the `await` a lowered `await using`
 * added included.
 */
function isWritten(
  handler: ArrowFunctionExpression | Function,
  helpers: ReadonlySet<string>,
): boolean {
  let found = false;
  walk(handler, {
    enter(this: WalkerThisContextEnter, node) {
      if (node.type === "CallExpression" && node.callee.type === "Identifier") {
        found ||= helpers.has(node.callee.name);
      }
      if (found || (node !== handler && isFunctionOrClass(node))) this.skip();
    },
  });
  return found;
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

function isUsing(node: Node | null): node is VariableDeclaration {
  return node?.type === "VariableDeclaration" && node.kind === "await using";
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
  return node.await || isUsing(node.left) ? node : undefined;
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
    const helpers = openers(program);
    let awaits = 0;
    let loops = 0;
    walk(program, {
      enter(node) {
        if (node.type !== "CallExpression") return;
        const typed = node.arguments.some(isAsyncHandler) && isSelfEnter(node);
        if (!typed && !isAsyncCallee(node, ctx)) return;
        for (const argument of node.arguments) {
          if (!isAsyncHandler(argument) || isWritten(argument, helpers)) continue;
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
