/**
 * `gwen:hoist-chunk-columns` reads each distinct `C.get(D)` of a chunk row loop once.
 * It runs only with `optimizer` on (`OPTIMIZER_UNITS` in `pipeline/registry.ts`).
 *
 * The loop shape is `for (const C of Q) { for (...) { ...C.get(D)... } }` in a frame callback
 * (`onBeforeUpdate`, `onUpdate`, `onAfterUpdate`, `onRender`) that is a direct statement of a
 * `defineSystem` or `defineActor` factory. The outer `for...of` is a direct statement of the
 * callback body and each inner `for` a direct statement of the outer body (one unit of work each).
 * For each inner loop the unit inserts `const _gwen_cN = C.get(D);` right before it, one statement
 * per distinct D in order of first appearance, and overwrites every `C.get(D)` of the loop with
 * the local. A user `const x = C.get(D)` keeps its declarator and becomes `const x = _gwen_cN;`.
 * `N` is one counter per module and skips every identifier name present in the module.
 * A loop with a call that runs user or engine code reads lazily: `let _gwen_cN;`, each read
 * becomes `(_gwen_cN ??= C.get(D))`, and each call resets the locals. A used call value is held
 * in a `_gwen_rN` across that reset, `N` counted the same way (`hoist-opaque-calls.ts`).
 * The unit emits no id, stride or offset, never reads `C.count` into a local, and returns no
 * edit for its own output: a hoisted loop holds no `C.get(D)`, or holds a `??=` read.
 *
 * A loop that fails a precondition stays byte-identical. The first failing id is recorded in
 * `skips` (module-internal, for the debug log): P1 outer loop, P2 query, P3 definition binding,
 * P4 inner loop, P5 body allow-list, P7 `@gwen-no-optimize`.
 * P5 is a closed `switch` on the node type: a type that is not listed fails it.
 * A row loop left alone for P1 to P5 that keeps a `C.get(D)` on each row is warned in dev
 * (`hoist-hint.ts`).
 * P7 is recorded for the outer loop when it is the opted-out statement, and for an inner loop
 * when the directive is on that `for` or on a statement nested inside it.
 * Identity of two references is identity of their `ScopeTracker` declaration
 * (`pipeline/scope-index.ts`), never the name: a shadowing local is another binding.
 * The scope index is built on the first loop that needs it, so a module with no candidate loop
 * pays nothing. Every walk of this file is read-only and every edit is against the original text.
 */

import type {
  ArrowFunctionExpression,
  CallExpression,
  ForOfStatement,
  ForStatement,
  Function,
  FunctionBody,
  Program,
} from "oxc-parser";
import type { ScopeTrackerNode } from "oxc-walker";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { createScopeIndex, type ScopeIndex } from "../pipeline/scope-index.js";
import type {
  GwenCallee,
  GwenSourceTransform,
  TransformContext,
  TransformEdit,
} from "../pipeline/types.js";
import type { Env } from "./hoist-allow-list.js";
import { allowed } from "./hoist-allow-list.js";
import { chunkGetObject } from "./hoist-allow-list.js";
import { declarationOf } from "./hoist-allow-list.js";
import { isChunkRef } from "./hoist-allow-list.js";
import { chunkHints, findRows, rowHints, warnRow, type Hint } from "./hoist-hint.js";
import { callEdits, collectOpaqueCalls, holdsLazyRead } from "./hoist-opaque-calls.js";

/** A precondition id of the ticket. */
export type Precondition = "P1" | "P2" | "P3" | "P4" | "P5" | "P7";

/** One loop that was left alone, and the first precondition it failed. */
export interface Skip {
  readonly start: number;
  readonly precondition: Precondition;
}

/** Edits, skips and dev warnings of one module. `run` returns the edits. */
export interface Analysis {
  readonly edits: readonly TransformEdit[];
  readonly skips: readonly Skip[];
  readonly hints: readonly Hint[];
}

type Func = ArrowFunctionExpression | Function;

/** Where a candidate outer loop sits: the factory body that must hold its query. */
interface Site {
  readonly factory: FunctionBody;
}

/** One `C.get(D)` call of an inner loop. */
interface Occurrence {
  readonly call: CallExpression;
  readonly def: ScopeTrackerNode;
  readonly defName: string;
}

/** The counter of one family of generated names. */
interface Serial {
  readonly prefix: "_gwen_c" | "_gwen_r";
  n: number;
}

function isFactory(callee: GwenCallee | null): boolean {
  return callee === "defineSystem" || callee === "defineActor";
}

function isFrameCallback(callee: GwenCallee | null): boolean {
  return (
    callee === "onBeforeUpdate" ||
    callee === "onUpdate" ||
    callee === "onAfterUpdate" ||
    callee === "onRender"
  );
}

function isFunctionNode(node: { type: string }): node is Func {
  return node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";
}

/** A statement or a declaration: the places where a directive is written. */
function isStatementLevel(node: { type: string }): boolean {
  return node.type.endsWith("Statement") || node.type.endsWith("Declaration");
}

/** The block body of a function, or null for an expression body. */
function blockOf(fn: Func): FunctionBody | null {
  const body = fn.body;
  if (body === null || body.type !== "BlockStatement") return null;
  return body;
}

function collectIdentifiers(program: Program): Set<string> {
  const names = new Set<string>();
  walk(program, {
    enter(node) {
      if (node.type !== "Identifier") return;
      names.add(node.name);
    },
  });
  return names;
}

function freshName(taken: Set<string>, serial: Serial): string {
  let name = `${serial.prefix}${serial.n}`;
  while (taken.has(name)) {
    serial.n += 1;
    name = `${serial.prefix}${serial.n}`;
  }
  taken.add(name);
  serial.n += 1;
  return name;
}

/** The whitespace that opens the line holding `at`. */
function lineIndent(code: string, at: number): string {
  const lineStart = code.lastIndexOf("\n", at - 1) + 1;
  let end = lineStart;
  while (end < at && code.charAt(end).trim() === "") end += 1;
  return code.slice(lineStart, end);
}

/** A definition the hoist may read from outside the loop: an import or a module `const`. */
function isStableDefinition(declaration: ScopeTrackerNode): boolean {
  if (declaration.type === "Import") return true;
  return (
    declaration.type === "Variable" &&
    declaration.scope === "" &&
    declaration.variableNode.kind === "const"
  );
}

/** P3: every `C.get(...)` of the loop. `null` when one of them breaks the rule. */
function readOccurrences(env: Env, loop: ForStatement): Occurrence[] | null {
  const found: Occurrence[] = [];
  let valid = true;
  walk(loop, {
    enter(this: WalkerThisContextEnter, node) {
      if (env.opaque.has(node)) return this.skip();
      if (node.type !== "CallExpression") return;
      const object = chunkGetObject(node, env.chunk);
      if (object === null) return;
      const only = node.arguments[0];
      if (
        node.optional ||
        node.arguments.length !== 1 ||
        only === undefined ||
        only.type !== "Identifier" ||
        !isChunkRef(env, object)
      ) {
        valid = false;
        env.refused ??= node;
        return;
      }
      const def = declarationOf(env, only);
      if (def === null || !env.defs.has(def) || !isStableDefinition(def)) {
        valid = false;
        env.refused ??= node;
        return;
      }
      found.push({ call: node, def, defName: only.name });
    },
  });
  if (!valid) return null;
  return found.sort((left, right) => left.call.start - right.call.start);
}

/** The tuple of `const Q = useQuery([D1, ..., Dn])` as declarations, or null. */
function queryDefinitions(
  ctx: TransformContext,
  scope: ScopeIndex,
  outer: ForOfStatement,
  site: Site,
): { query: ScopeTrackerNode; defs: ScopeTrackerNode[] } | null {
  const right = outer.right;
  if (right.type !== "Identifier") return null;
  const query = scope.declarationAt(right.start);
  if (query === null || query === undefined || query.type !== "Variable") return null;
  if (query.variableNode.kind !== "const") return null;
  if (!site.factory.body.includes(query.variableNode)) return null;
  for (const declarator of query.variableNode.declarations) {
    if (declarator.id.type !== "Identifier" || declarator.id.start !== query.node.start) continue;
    const init = declarator.init;
    if (init === null || init.type !== "CallExpression") return null;
    if (ctx.resolveCallee(init) !== "useQuery" || init.arguments.length !== 1) return null;
    const tuple = ctx.definerOf(init) === null ? init.arguments[0] : undefined;
    if (tuple === undefined || tuple.type !== "ArrayExpression") return null;
    if (tuple.elements.length === 0) return null;
    const defs: ScopeTrackerNode[] = [];
    for (const element of tuple.elements) {
      if (element === null || element.type !== "Identifier") return null;
      const def = scope.declarationAt(element.start);
      if (def !== null && def !== undefined) defs.push(def);
    }
    return { query, defs };
  }
  return null;
}

/** The inserts and overwrites of one inner loop. Names are taken only here, once it passed. */
function loopEdits(
  code: string,
  loop: ForStatement,
  env: Env,
  occurrences: readonly Occurrence[],
  taken: Set<string>,
  serials: { readonly column: Serial; readonly result: Serial },
): TransformEdit[] {
  const edits: TransformEdit[] = [];
  const names = new Map<ScopeTrackerNode, string>();
  const indent = lineIndent(code, loop.start);
  const lazy = env.opaque.size > 0;
  for (const { call, def, defName } of occurrences) {
    const read = `${env.chunk}.get(${defName})`;
    let name = names.get(def);
    if (name === undefined) {
      name = freshName(taken, serials.column);
      names.set(def, name);
      // Lazy: no read before the loop, since an earlier call may have released the query.
      const line = lazy ? `let ${name};` : `const ${name} = ${read};`;
      edits.push({ kind: "insert", at: loop.start, text: `${line}\n${indent}` });
    }
    const text = lazy ? `(${name} ??= ${read})` : name;
    edits.push({ kind: "overwrite", start: call.start, end: call.end, text });
  }
  if (!lazy) return edits;
  const reads = new Set(occurrences.map((occurrence) => occurrence.call.start));
  const hold = (): string => {
    const name = freshName(taken, serials.result);
    edits.push({ kind: "insert", at: loop.start, text: `let ${name};\n${indent}` });
    return name;
  };
  const calls = callEdits(code, env, loop, [...names.values()], reads, hold);
  return [...edits, ...calls];
}

export function analyse(program: Program, ctx: TransformContext): Analysis {
  const scope = createScopeIndex(program);
  const sites = new Map<ForOfStatement, Site>();
  const edits: TransformEdit[] = [];
  const skips: Skip[] = [];
  const hints: Hint[] = [];
  const serials = {
    column: { prefix: "_gwen_c", n: 0 },
    result: { prefix: "_gwen_r", n: 0 },
  } as const satisfies Record<string, Serial>;
  let taken: Set<string> | undefined;

  /** Every `for...of` that is a direct statement of a frame callback of this factory. */
  function register(factory: Func): void {
    const body = blockOf(factory);
    if (body === null) return;
    for (const statement of body.body) {
      if (statement.type !== "ExpressionStatement") continue;
      const frame = statement.expression;
      if (frame.type !== "CallExpression" || !isFrameCallback(ctx.resolveCallee(frame))) continue;
      const callback = frame.arguments[0];
      if (callback === undefined || !isFunctionNode(callback)) continue;
      const inner = blockOf(callback);
      if (inner === null) continue;
      for (const loop of inner.body) {
        if (loop.type === "ForOfStatement") sites.set(loop, { factory: body });
      }
    }
  }

  function skip(start: number, precondition: Precondition): void {
    skips.push({ start, precondition });
  }

  /** P7: the directive is on the inner `for` or on a statement nested inside it. */
  function hasOptOut(loop: Hint["loop"]): boolean {
    let found = false;
    walk(loop, {
      enter(node) {
        if (isStatementLevel(node) && ctx.isOptedOut(node)) found = true;
      },
    });
    return found;
  }

  function visit(outer: ForOfStatement, site: Site): void {
    const rows = findRows(ctx, program, scope, outer, hasOptOut);
    const left = outer.left;
    const declarator = left.type === "VariableDeclaration" ? left.declarations[0] : undefined;
    if (
      left.type !== "VariableDeclaration" ||
      left.kind !== "const" ||
      left.declarations.length !== 1 ||
      declarator === undefined ||
      declarator.id.type !== "Identifier" ||
      outer.await ||
      outer.right.type !== "Identifier"
    ) {
      skip(outer.start, "P1");
      if (rows !== null) hints.push(...chunkHints(ctx.code, rows, "P1"));
      return;
    }
    const chunk = declarator.id.name;
    const body = outer.body;
    const quiet = ctx.isOptedOut(body);
    const loops: ForStatement[] = [];
    for (const statement of body.type === "BlockStatement" ? body.body : []) {
      if (statement.type === "ForStatement") loops.push(statement);
    }
    const inners = loops.filter((loop) => !holdsLazyRead(loop, chunk));
    const query = queryDefinitions(ctx, scope, outer, site);
    if (query === null) {
      // A lazy read marks the unit's own output, whose tuple `query-hoist` moved: no report.
      if (inners.length !== loops.length) return;
      skip(outer.start, "P2");
      if (rows !== null) hints.push(...chunkHints(ctx.code, rows, "P2"));
      return;
    }
    if (rows !== null) {
      const nested = rows.loops.filter((row) => !loops.some((direct) => direct === row));
      hints.push(...chunkHints(ctx.code, rows, "P4", nested));
    }
    if (loops.length === 0) {
      skip(outer.start, "P4");
      return;
    }
    const shared = {
      scope,
      outer: left,
      chunk,
      defs: new Set(query.defs),
      banned: new Set([query.query, ...query.defs]),
    };
    for (const loop of inners) {
      if (hasOptOut(loop)) {
        skip(loop.start, "P7");
        continue;
      }
      const env: Env = { ...shared, opaque: new Set() };
      const refused = collectOpaqueCalls(env, loop);
      const occurrences = readOccurrences(env, loop);
      if (occurrences === null) {
        skip(loop.start, "P3");
        if (!quiet) hints.push(...rowHints(env, loop, "P3"));
        continue;
      }
      // The allow-list runs on a refused call too: it may refuse an earlier node.
      const passed = allowed(env, loop);
      if (refused || !passed) {
        skip(loop.start, "P5");
        if (!quiet) hints.push(...rowHints(env, loop, "P5"));
        continue;
      }
      if (occurrences.length === 0) continue;
      taken ??= collectIdentifiers(program);
      edits.push(...loopEdits(ctx.code, loop, env, occurrences, taken, serials));
    }
  }

  walk(program, {
    enter(this: WalkerThisContextEnter, node) {
      const callee = node.type === "CallExpression" ? ctx.resolveCallee(node) : null;
      const guarded = isStatementLevel(node) || isFrameCallback(callee);
      if (guarded && ctx.isOptedOut(node)) {
        if (node.type === "ForOfStatement" && sites.has(node)) skip(node.start, "P7");
        this.skip();
        return;
      }
      if (node.type === "CallExpression" && isFactory(callee)) {
        for (const argument of node.arguments) {
          if (isFunctionNode(argument)) register(argument);
        }
        return;
      }
      if (node.type !== "ForOfStatement") return;
      const site = sites.get(node);
      if (site !== undefined) visit(node, site);
    },
  });
  return { edits, skips, hints };
}

export const hoistChunkColumns: GwenSourceTransform = {
  name: "gwen:hoist-chunk-columns",
  run(program, ctx) {
    const found = analyse(program, ctx);
    for (const skip of found.skips) ctx.debug(skip, skip.precondition);
    for (const hint of found.hints) warnRow(ctx, hint);
    return found.edits;
  },
};
