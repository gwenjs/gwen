/**
 * The calls of a row loop that run user or engine code, for `gwen:hoist-chunk-columns`. Only
 * such a call can release the query or move the memory. In a loop that holds one, a column
 * local is `undefined` or what `C.get(D)` would return now, since every call resets the locals
 * and the next read takes the column again. The text of a call is kept as written.
 */

import type { BlockStatement, CallExpression, ForStatement, Node } from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import type { TransformEdit } from "../pipeline/types.js";
import type { Env } from "./hoist-allow-list.js";
import { chunkGetObject, declarationOf, isChunkRef } from "./hoist-allow-list.js";

/**
 * `Math.*`, `C.entityId(e)` with no `?.`, or a `get` on the name of `C`, which P3 judges.
 * `entityId` reads the id lanes of the chunk: it neither releases the query nor moves memory.
 */
export function runsNoUserCode(env: Env, call: CallExpression): boolean {
  if (chunkGetObject(call, env.chunk) !== null) return true;
  const callee = call.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return false;
  const object = callee.object;
  if (object.type !== "Identifier") return false;
  if (object.name === "Math") return declarationOf(env, object) === null;
  if (call.optional || callee.optional || callee.property.name !== "entityId") return false;
  return isChunkRef(env, object);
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

/** The first `await`, `yield` or `eval` in a call: the loop stays as written. */
function refusingNode(call: Node): Node | undefined {
  let found: Node | undefined;
  walk(call, {
    enter(node) {
      if (node.type === "AwaitExpression" || node.type === "YieldExpression") found ??= node;
      if (node.type === "CallExpression" && isEval(node.callee)) found ??= node;
    },
  });
  return found;
}

/**
 * Adds the outermost opaque calls of `loop` to `env.opaque`, in source order: a call, or the
 * whole optional chain that ends in one. True when one of them refuses the loop.
 */
export function collectOpaqueCalls(env: Env, loop: ForStatement): boolean {
  let refused = false;
  walk(loop, {
    enter(this: WalkerThisContextEnter, node) {
      const call = node.type === "ChainExpression" ? node.expression : node;
      if (call.type !== "CallExpression" || runsNoUserCode(env, call)) return;
      env.opaque.add(node);
      const refusing = refusingNode(node);
      if (refusing !== undefined) {
        refused = true;
        env.call ??= refusing;
      }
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
 * The reset of the column `locals` after each call: the comma form for a whole statement, else
 * the value is held across it in a name that `hold` declares. A statement of a list that now
 * starts with `(` gets a `;` when the one above does not end with it.
 */
export function callEdits(
  code: string,
  env: Env,
  loop: ForStatement,
  locals: readonly string[],
  reads: ReadonlySet<number>,
  hold: () => string,
): TransformEdit[] {
  const blocks: BlockStatement[] = [];
  const statements = new Set<Node>();
  walk(loop, {
    enter(this: WalkerThisContextEnter, node) {
      if (env.opaque.has(node)) return this.skip();
      if (node.type === "ExpressionStatement") statements.add(node.expression);
      if (node.type === "BlockStatement") blocks.push(node);
    },
  });
  const reset = `, ${locals.join(" = ")} = undefined`;
  const opened = new Set(reads);
  const calls: TransformEdit[] = [];
  for (const call of env.opaque) {
    if (statements.has(call)) {
      calls.push({ kind: "insert", at: call.end, text: reset });
      continue;
    }
    const name = hold();
    opened.add(call.start);
    calls.push(
      { kind: "insert", at: call.start, text: `(${name} = ` },
      { kind: "insert", at: call.end, text: `${reset}, ${name})` },
    );
  }
  const edits: TransformEdit[] = [];
  for (const { body } of blocks) {
    for (const [index, statement] of body.entries()) {
      const previous = body[index - 1];
      if (previous === undefined || !opened.has(statement.start)) continue;
      if (code.charAt(previous.end - 1) === ";") continue;
      edits.push({ kind: "insert", at: statement.start, text: ";" });
    }
  }
  return [...edits, ...calls];
}
