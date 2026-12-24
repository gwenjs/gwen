import type { CallExpression, Node, VariableDeclaration } from "oxc-parser";
import type { ScopeTrackerNode } from "oxc-walker";
import type { ScopeIndex } from "../pipeline/scope-index.js";

/** A name with a position: every `Identifier` variant of the parser has both. */
interface Ident {
  readonly name: string;
  readonly start: number;
}

/** What the allow-list needs to judge one inner loop. */
export interface Env {
  readonly scope: ScopeIndex;
  /** The `for (const C of Q)` declaration: the identity of `C`. */
  readonly outer: VariableDeclaration;
  readonly chunk: string;
  /** The declarations of the definitions in the tuple of `Q`. */
  readonly defs: ReadonlySet<ScopeTrackerNode>;
  /** `Q` and the definitions: a write to one of them is refused. */
  readonly banned: ReadonlySet<ScopeTrackerNode>;
  /** The calls of the loop that run user or engine code (`hoist-opaque-calls.ts`). */
  readonly opaque: Set<Node>;
  /** The first node that P3 or the allow-list refused. */
  refused?: Node;
  /** The first `await`, `yield` or `eval` of a call that leaves the loop as written. */
  call?: Node;
}

/** Drops parentheses, `as`, `satisfies` and `!`: they change the type, not the value. */
function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression;
  }
  return current;
}

export function declarationOf(env: Env, at: Ident): ScopeTrackerNode | null {
  const declaration = env.scope.declarationAt(at.start);
  return declaration === undefined ? null : declaration;
}

/** True when `at` is a reference to the loop variable `C` (same binding, not the same name). */
export function isChunkRef(env: Env, at: Ident): boolean {
  if (at.name !== env.chunk) return false;
  const declaration = declarationOf(env, at);
  return (
    declaration !== null &&
    declaration.type === "Variable" &&
    declaration.variableNode === env.outer
  );
}

/** The object of a `X.get(...)` callee when `X` is named like the loop variable. */
export function chunkGetObject(call: CallExpression, chunk: string): Ident | null {
  const callee = call.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  if (callee.property.type !== "Identifier" || callee.property.name !== "get") return null;
  const object = callee.object;
  if (object.type !== "Identifier" || object.name !== chunk) return null;
  return object;
}

/** `C.get(D)`: the exact shape the unit hoists, `C` bound to the outer loop. */
function isColumnCall(env: Env, node: Node): boolean {
  if (node.type !== "CallExpression" || node.optional) return false;
  const object = chunkGetObject(node, env.chunk);
  if (object === null || !isChunkRef(env, object)) return false;
  const only = node.arguments[0];
  return node.arguments.length === 1 && only !== undefined && only.type === "Identifier";
}

/** A `const` local whose declarator init is `C.get(D)`. */
function isColumnAlias(env: Env, at: Ident): boolean {
  const declaration = declarationOf(env, at);
  if (declaration === null || declaration.type !== "Variable") return false;
  if (declaration.variableNode.kind !== "const") return false;
  for (const declarator of declaration.variableNode.declarations) {
    if (declarator.id.type !== "Identifier") continue;
    if (declarator.id.start !== declaration.node.start) continue;
    return declarator.init !== null && isColumnCall(env, unwrap(declarator.init));
  }
  return false;
}

/** The innermost value of a member chain: wrappers and `.x` / `[e]` steps removed. */
function chainRoot(node: Node): Node {
  let current = unwrap(node);
  while (current.type === "MemberExpression") current = unwrap(current.object);
  return current;
}

/** Every step is a plain member and every `[e]` index passes the allow-list. */
function stepsAllowed(env: Env, member: Node): boolean {
  let current = unwrap(member);
  while (current.type === "MemberExpression") {
    if (current.optional) return false;
    if (current.computed) {
      if (!allowed(env, current.property)) return false;
    } else if (current.property.type !== "Identifier") {
      return false;
    }
    current = unwrap(current.object);
  }
  return true;
}

/** `C.count`, as a whole chain and nothing else. */
function isCountRead(env: Env, member: Node): boolean {
  if (member.type !== "MemberExpression" || member.computed || member.optional) return false;
  if (member.property.type !== "Identifier" || member.property.name !== "count") return false;
  const object = unwrap(member.object);
  return object.type === "Identifier" && isChunkRef(env, object);
}

/** What a member chain is rooted at. */
function rootedAtColumn(env: Env, root: Node): boolean {
  if (isColumnCall(env, root)) return true;
  return root.type === "Identifier" && isColumnAlias(env, root);
}

function allowedMember(env: Env, member: Node): boolean {
  // The root first: a member that is refused as a whole is met before its indexes.
  const root = chainRoot(member);
  const known =
    rootedAtColumn(env, root) ||
    isCountRead(env, unwrap(member)) ||
    (root.type === "Identifier" && root.name === "Math" && declarationOf(env, root) === null);
  return known && stepsAllowed(env, member);
}

/** A write target: a local that is not `C`, `Q` or a definition, or a column member chain. */
function allowedTarget(env: Env, target: Node): boolean {
  const node = unwrap(target);
  if (node.type === "Identifier") {
    const declaration = declarationOf(env, node);
    if (declaration === null || env.banned.has(declaration)) return false;
    return !isChunkRef(env, node);
  }
  if (node.type !== "MemberExpression") return false;
  return rootedAtColumn(env, chainRoot(node)) && stepsAllowed(env, node);
}

/** A call outside `env.opaque`: `C.get(D)`, `C.entityId(e)` or `Math.*`. */
function allowedCall(env: Env, call: CallExpression): boolean {
  if (call.optional) return false;
  if (chunkGetObject(call, env.chunk) !== null) return isColumnCall(env, call);
  return call.arguments.every((item) => item.type !== "SpreadElement" && allowed(env, item));
}

function allowedDeclaration(env: Env, declaration: VariableDeclaration): boolean {
  if (declaration.kind !== "let" && declaration.kind !== "const") return false;
  for (const declarator of declaration.declarations) {
    if (declarator.id.type !== "Identifier") return false;
    if (declarator.init !== null && !allowed(env, declarator.init)) return false;
  }
  return true;
}

function allowedOptional(env: Env, node: Node | null): boolean {
  return node === null || allowed(env, node);
}

/**
 * The P5 allow-list. A closed `switch`: a node type that is not a case is refused, and so is a
 * type annotation, since only the named children of an allowed node are visited. A call of
 * `env.opaque` is kept as written, so nothing inside it is judged.
 */
export function allowed(env: Env, node: Node): boolean {
  const ok = judge(env, node);
  // The deepest refused node is left first, so it is the one kept.
  if (!ok) env.refused ??= node;
  return ok;
}

function judge(env: Env, node: Node): boolean {
  if (env.opaque.has(node)) return true;
  switch (node.type) {
    case "Identifier":
      return node.name !== "arguments";
    case "Literal":
      return true;
    case "UnaryExpression":
      return node.operator !== "delete" && allowed(env, node.argument);
    case "BinaryExpression":
    case "LogicalExpression":
      return allowed(env, node.left) && allowed(env, node.right);
    case "ConditionalExpression":
      return (
        allowed(env, node.test) && allowed(env, node.consequent) && allowed(env, node.alternate)
      );
    case "UpdateExpression":
      return allowedTarget(env, node.argument);
    case "SequenceExpression":
      return node.expressions.every((item) => allowed(env, item));
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      return allowed(env, node.expression);
    case "AssignmentExpression":
      return allowedTarget(env, node.left) && allowed(env, node.right);
    case "MemberExpression":
      return allowedMember(env, node);
    case "CallExpression":
      return allowedCall(env, node);
    case "ExpressionStatement":
      return allowed(env, node.expression);
    case "VariableDeclaration":
      return allowedDeclaration(env, node);
    case "IfStatement":
      return (
        allowed(env, node.test) &&
        allowed(env, node.consequent) &&
        allowedOptional(env, node.alternate)
      );
    case "BlockStatement":
      return node.body.every((item) => allowed(env, item));
    case "ForStatement":
      return (
        allowedOptional(env, node.init) &&
        allowedOptional(env, node.test) &&
        allowedOptional(env, node.update) &&
        allowed(env, node.body)
      );
    case "BreakStatement":
    case "ContinueStatement":
      return node.label === null;
    case "EmptyStatement":
      return true;
    default:
      return false;
  }
}
