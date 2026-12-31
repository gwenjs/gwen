/**
 * The dev warning `VITE:CHUNK_LOOP_NOT_HOISTED` of `gwen:hoist-chunk-columns`: a row loop that
 * the unit leaves as written (P1 to P5) and that reads `C.get(...)` on each row, outside a call.
 * The text of each precondition is general: it holds for every construct that fails it. For P1,
 * P2 and P4 a row loop is an outermost loop of the body of a `for...of` over a `const` set by
 * `useQuery(...)`, and in doubt it is silent. Nothing here edits.
 */

import type { ForOfStatement, ForStatement, Node, Program, VariableDeclaration } from "oxc-parser";
import { ViteErrorCodes } from "../errors.generated.js";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { lineColumn } from "../pipeline/parse.js";
import type { ScopeIndex } from "../pipeline/scope-index.js";
import type { TransformContext } from "../pipeline/types.js";
import type { Env } from "./hoist-allow-list.js";
import { chunkGetObject, isChunkRef } from "./hoist-allow-list.js";
import { holdsLazyRead, runsNoUserCode } from "./hoist-opaque-calls.js";

/** One refused row loop, the chunk it reads and the source that refuses it. */
export interface Hint {
  readonly loop: Node;
  readonly chunk: string;
  readonly at: { readonly start: number; readonly end: number };
  readonly what: string;
  readonly fix: string;
}

const optOut = 'or put "// @gwen-no-optimize" above the loop.';

/** What a row runs: not what is evaluated once before the first row. */
function rowParts(loop: Node): ReadonlyArray<Node | null> {
  if (loop.type === "ForStatement") return [loop.test, loop.update, loop.body];
  if (loop.type === "ForOfStatement" || loop.type === "ForInStatement") return [loop.body];
  if (loop.type !== "WhileStatement" && loop.type !== "DoWhileStatement") return [];
  return [loop.test, loop.body];
}

/** True when a row of `loop` reads `C.get(...)` outside a call that runs user code. */
function readsPerRow(env: Env, loop: Node, ignored: (node: Node) => boolean): boolean {
  let found = false;
  for (const part of rowParts(loop)) {
    if (part === null) continue;
    walk(part, {
      enter(this: WalkerThisContextEnter, node) {
        if (node.type.includes("Function") || ignored(node)) return this.skip();
        if (node.type !== "CallExpression") return;
        const object = chunkGetObject(node, env.chunk);
        if (object !== null && isChunkRef(env, object)) found = true;
        else if (!runsNoUserCode(env, node)) this.skip();
      },
    });
  }
  return found;
}

/**
 * The hint of a refused row loop, or none when no row of it reads `C.get(...)`. P3 names its
 * first call; P5 the first in source order of the refused node and the refused call.
 */
export function rowHints(env: Env, loop: ForStatement, precondition: "P3" | "P5"): Hint[] {
  const refused = precondition === "P3" ? [env.refused] : [env.refused, env.call];
  const found = refused.filter((node) => node !== undefined);
  const [at] = found.sort((left, right) => left.start - right.start);
  if (at === undefined || !readsPerRow(env, loop, () => false)) return [];
  return [{ loop, chunk: env.chunk, at, ...textOf(precondition, env.chunk) }];
}

function textOf(precondition: "P3" | "P5", chunk: string): { what: string; fix: string } {
  if (precondition === "P3") {
    return {
      what: "is not a column read the hoist can move",
      fix:
        `call get on the loop's "${chunk}" only as ${chunk}.get(Def), with Def in the useQuery ` +
        `array and an import or a module const, and rename any other "${chunk}"; ${optOut}`,
    };
  }
  return {
    what: "is not a form the hoist reads in a row loop",
    fix:
      "write the loop without it (for example, read a value before the loop, or move the work into " +
      `a function that the loop calls), ${optOut}`,
  };
}

/** The `Q` of `for (... of Q)` when it is a `const` set by `useQuery(...)`, else null. */
function queryConst(ctx: TransformContext, scope: ScopeIndex, right: Node) {
  if (right.type !== "Identifier") return null;
  const found = scope.declarationAt(right.start);
  if (found?.type !== "Variable" || found.variableNode.kind !== "const") return null;
  const declaration = found.variableNode;
  const init = declaration.declarations.find((one) => one.id.start === found.node.start)?.init;
  if (init?.type !== "CallExpression" || ctx.resolveCallee(init) !== "useQuery") return null;
  if (ctx.definerOf(init) !== null) return null;
  return { name: right.name, declaration, init };
}

/** The name `C` of a chunk loop and the declaration that binds it. */
function chunkOf(scope: ScopeIndex, left: ForOfStatement["left"]) {
  if (left.type === "VariableDeclaration") {
    const id = left.declarations[0]?.id;
    return id?.type === "Identifier" ? { chunk: id.name, binding: left } : null;
  }
  if (left.type !== "Identifier") return null;
  const found = scope.declarationAt(left.start);
  if (found?.type !== "Variable") return null;
  return { chunk: left.name, binding: found.variableNode };
}

/** True when `node` uses a name that is declared inside `loop`, its head included. */
function usesNameOf(scope: ScopeIndex, node: Node, loop: Node): boolean {
  let found = false;
  walk(node, {
    enter(inner) {
      if (inner.type !== "Identifier") return;
      const at = scope.declarationAt(inner.start)?.node.start;
      if (at !== undefined && at >= loop.start && at < loop.end) found = true;
    },
  });
  return found;
}

/** A chunk loop over a `const` set by `useQuery`, and its row loops that read on each row. */
export interface Rows {
  readonly outer: ForOfStatement;
  readonly chunk: string;
  readonly query: string;
  readonly declaration: VariableDeclaration;
  readonly loops: readonly Node[];
}

/**
 * The rows of `outer`, or null: not such a chunk loop, `@gwen-no-optimize` on its body or on
 * the query, or the output of the units, where `query-hoist` moved the array to `_gwen_qN`.
 */
export function findRows(
  ctx: TransformContext,
  program: Program,
  scope: ScopeIndex,
  outer: ForOfStatement,
  optedOut: (loop: Node) => boolean,
): Rows | null {
  const query = queryConst(ctx, scope, outer.right);
  const names = query === null ? null : chunkOf(scope, outer.left);
  if (query === null || names === null || ctx.isOptedOut(outer.body)) return null;
  const { declaration, init } = query;
  const around = program.body.filter(
    (one) => one.start <= declaration.start && declaration.end <= one.end,
  );
  if ([declaration, ...around].some((node) => ctx.isOptedOut(node))) return null;
  const array = init.arguments[0];
  if (array?.type === "Identifier" && array.name.startsWith("_gwen_q")) return null;
  const { chunk, binding } = names;
  const none: ReadonlySet<never> = new Set();
  const env: Env = { scope, outer: binding, chunk, defs: none, banned: none, opaque: new Set() };
  const isQueryLoop = (node: Node): boolean =>
    node.type === "ForOfStatement" && queryConst(ctx, scope, node.right) !== null;
  const loops: Node[] = [];
  walk(outer.body, {
    enter(this: WalkerThisContextEnter, node) {
      if (node.type.includes("Function") || ctx.isOptedOut(node)) return this.skip();
      if (!node.type.startsWith("For") && !node.type.endsWith("WhileStatement")) return;
      this.skip();
      if (isQueryLoop(node) || holdsLazyRead(node, chunk) || optedOut(node)) return;
      const ignored = (inner: Node): boolean =>
        isQueryLoop(inner) ||
        (inner.type === "CallExpression" &&
          chunkGetObject(inner, chunk) !== null &&
          inner.arguments.some((argument) => usesNameOf(scope, argument, node)));
      if (readsPerRow(env, node, ignored)) loops.push(node);
    },
  });
  return { outer, chunk, query: query.name, declaration, loops };
}

/** The hints of the row loops of a chunk loop that fails P1, P2 or P4. */
export function chunkHints(
  code: string,
  rows: Rows,
  precondition: "P1" | "P2" | "P4",
  loops: readonly Node[] = rows.loops,
): Hint[] {
  const { outer, chunk, query, declaration } = rows;
  const head = `for (const ${chunk} of ${query})`;
  const direct = '"for" directly in the braces of the chunk loop';
  const texts = {
    P1: [`is not a plain "${head}" loop`, `write "${head}"`],
    P2: [
      "is not a query the hoist can read",
      `declare "${query}" directly in the system or actor function as useQuery([A, B]), with plain names`,
    ],
    P4: [`is not a ${direct}`, `write it as a ${direct}`],
  } as const satisfies Record<typeof precondition, readonly [string, string]>;
  const [what, fix] = texts[precondition];
  const headEnd = code.indexOf(")", outer.right.end) + 1;
  const quoted = { P1: { start: outer.start, end: headEnd }, P2: declaration, P4: null };
  return loops.map((loop) => {
    const at = quoted[precondition] ?? loop;
    return { loop, chunk, at, what, fix: `${fix}, ${optOut}` };
  });
}

/** The refused construct on one line, without its semicolon, cut to 60 characters. */
function quoteOf(code: string, at: Hint["at"]): string {
  const lines = code.slice(at.start, at.end).split("\n");
  const line = lines.map((part) => part.trim()).join(" ");
  const source = line.endsWith(";") ? line.slice(0, -1) : line;
  return source.length > 60 ? `${source.slice(0, 57)}...` : source;
}

/**
 * Warns at the row loop, with the source that refuses it. Silent in production. The pipeline
 * does not log it again while the loop, that source and the reason stay the same.
 */
export function warnRow(ctx: TransformContext, { loop, chunk, at, what, fix }: Hint): void {
  if (process.env["NODE_ENV"] === "production") return;
  const line = lineColumn(ctx.code, at.start).line;
  const once = [loop, at].map(({ start, end }) => ctx.code.slice(start, end));
  ctx.warn(
    ViteErrorCodes.CHUNK_LOOP_NOT_HOISTED,
    loop,
    `The row loop reads ${chunk}.get() on every row: line ${line}, "${quoteOf(ctx.code, at)}" ${what}.`,
    { hint: fix, once: JSON.stringify([...once, what]) },
  );
}
