/**
 * The calls of a row loop that run user or engine code, for `gwen:hoist-chunk-columns`. Only
 * such a call can release the query or move the memory. A loop is hoisted when each of them is a
 * whole statement: a column local is then `undefined` or what `C.get(D)` would return now,
 * since every call resets the locals and the next read takes the column again.
 */

import type { BlockStatement, ForStatement, Node } from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import type { TransformEdit } from "../pipeline/types.js";
import type { Env } from "./hoist-allow-list.js";
import { chunkGetObject, declarationOf } from "./hoist-allow-list.js";

/** A call, or an optional chain that ends in one, other than `C.get(D)` and `Math.*`. */
function isOpaqueCall(env: Env, node: Node): boolean {
  const call = node.type === "ChainExpression" ? node.expression : node;
  if (call.type !== "CallExpression" || chunkGetObject(call, env.chunk) !== null) return false;
  const callee = call.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return true;
  const object = callee.object;
  if (object.type !== "Identifier" || object.name !== "Math") return true;
  return declarationOf(env, object) !== null;
}

/** A call of the name `eval`, through parentheses and type wrappers. */
function isEval(callee: Node): boolean {
  let current = callee;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression;
  }
  return current.type === "Identifier" && current.name === "eval";
}

/** An `await`, a `yield` or an `eval` in a call: the loop stays as written. */
function refusesLoop(call: Node): boolean {
  let found = false;
  walk(call, {
    enter(node) {
      if (node.type === "AwaitExpression" || node.type === "YieldExpression") found = true;
      if (node.type === "CallExpression" && isEval(node.callee)) found = true;
    },
  });
  return found;
}

/**
 * Adds to `env.opaque` each opaque call of `loop` that is a whole statement. A call whose value
 * is used is not added, so the allow list refuses it. True when one of them refuses the loop.
 */
export function collectStatementCalls(env: Env, loop: ForStatement): boolean {
  let refused = false;
  walk(loop, {
    enter(this: WalkerThisContextEnter, node) {
      if (node.type !== "ExpressionStatement" || !isOpaqueCall(env, node.expression)) return;
      env.opaque.add(node.expression);
      if (refusesLoop(node.expression)) refused = true;
      this.skip();
    },
  });
  return refused;
}

/** The loop holds `x ??= C.get(D)`, which this unit writes: there is nothing left to do. */
export function holdsLazyRead(loop: ForStatement, chunk: string): boolean {
  let found = false;
  walk(loop, {
    enter(node) {
      if (node.type !== "AssignmentExpression" || node.operator !== "??=") return;
      if (node.right.type !== "CallExpression") return;
      if (chunkGetObject(node.right, chunk) !== null) found = true;
    },
  });
  return found;
}

/**
 * The reset of the column `locals` after each call, in the comma form. A statement of a list
 * that now starts with a read gets a `;` when the one above does not end with it.
 */
export function callEdits(
  code: string,
  env: Env,
  loop: ForStatement,
  locals: readonly string[],
  reads: ReadonlySet<number>,
): TransformEdit[] {
  const blocks: BlockStatement[] = [];
  walk(loop, {
    enter(this: WalkerThisContextEnter, node) {
      if (env.opaque.has(node)) return this.skip();
      if (node.type === "BlockStatement") blocks.push(node);
    },
  });
  const edits: TransformEdit[] = [];
  for (const { body } of blocks) {
    for (const [index, statement] of body.entries()) {
      const previous = body[index - 1];
      if (previous === undefined || !reads.has(statement.start)) continue;
      if (code.charAt(previous.end - 1) === ";") continue;
      edits.push({ kind: "insert", at: statement.start, text: ";" });
    }
  }
  const reset = `, ${locals.join(" = ")} = undefined`;
  for (const call of env.opaque) edits.push({ kind: "insert", at: call.end, text: reset });
  return edits;
}
