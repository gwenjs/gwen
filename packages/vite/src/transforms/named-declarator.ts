/**
 * Variable declarators whose initializer calls `callee`, resolved by import binding.
 * `export const` is the inner declaration. `kind` keeps one declaration kind.
 *
 * A `defineActor` call under `satisfies`, `as` or another wrapper counts too, in a module-level
 * statement and when its arguments surely hold no name. Elsewhere one binding may make two actors,
 * and `(X, factory)` may be `(name, factory)`: an imported `X` is read (`imported-prefab.ts`).
 *
 * Such an actor takes its binding as its name, in release too: an engine refuses a second actor of
 * that name (`CORE:ACTOR_NAME_DUPLICATE`).
 *
 * A definer with `takesName` that makes an actor, a system or a prefab follows the rules of
 * `defineActor`. A definer without it takes no name.
 */

import type {
  CallExpression,
  Node,
  Program,
  VariableDeclaration,
  VariableDeclarator,
} from "oxc-parser";
import { walk } from "../oxc/index.js";
import type { GwenCallee, TransformContext } from "../pipeline/types.js";
import { unwrap } from "./unwrap.js";

export interface NamedDeclarator {
  readonly name: string;
  readonly declaration: VariableDeclaration;
  readonly declarator: VariableDeclarator;
  readonly call: CallExpression;
  /** The initializer is not the call itself. */
  readonly wrapped: boolean;
}

/** Variable declarations that are statements of `program.body`, once per module. */
export function topLevelVariableDeclarations(program: Program): ReadonlySet<VariableDeclaration> {
  const declarations = new Set<VariableDeclaration>();
  for (const statement of program.body) {
    if (statement.type === "VariableDeclaration") {
      declarations.add(statement);
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration" || statement.declaration === null) continue;
    if (statement.declaration.type !== "VariableDeclaration") continue;
    declarations.add(statement.declaration);
  }
  return declarations;
}

type Callees = Pick<TransformContext, "resolveCallee">;
type Definers = Callees & Pick<TransformContext, "definerOf">;

export function isPrefabCall(node: Node, ctx: Callees): boolean {
  return node.type === "CallExpression" && ctx.resolveCallee(node) === "definePrefab";
}

/** A module `const` of `name` holds a `definePrefab()` call. */
export function isPrefabConst(
  name: string,
  topLevel: ReadonlySet<VariableDeclaration>,
  ctx: Callees,
): boolean {
  for (const declaration of topLevel) {
    if (declaration.kind !== "const") continue;
    for (const { id, init } of declaration.declarations) {
      if (id.type !== "Identifier" || id.name !== name || init === null) continue;
      return isPrefabCall(unwrap(init), ctx);
    }
  }
  return false;
}

/** A call that surely gives no name takes one: `defineActor`, or a definer with `takesName`. */
export function takesBindingName(call: CallExpression, ctx: Definers): boolean {
  const definer = ctx.definerOf(call);
  if (definer === null) return ctx.resolveCallee(call) === "defineActor";
  const { makes, takesName } = definer;
  return takesName === true && (makes === "actor" || makes === "system" || makes === "prefab");
}

function isText(node: Node): boolean {
  return (
    node.type === "TemplateLiteral" || (node.type === "Literal" && typeof node.value === "string")
  );
}

/** The string or template `node` is, or the one the `const` it names holds, under any wrapper. */
function textOf(node: Node, ctx: TransformContext): Node | null {
  const value = unwrap(node);
  if (value.type !== "Identifier") return isText(value) ? value : null;
  const bound = ctx.bindingOf(value);
  if (bound?.type !== "Variable" || bound.variableNode.kind !== "const") return null;
  const declarator = bound.variableNode.declarations.find(
    ({ id }) => id.start === bound.node.start,
  );
  if (!declarator?.init) return null;
  const init = unwrap(declarator.init);
  return isText(init) ? init : null;
}

/** A definer's given name. `undefined`: none, the build writes one. `null`: the run knows it. */
export function givenName(call: CallExpression, ctx: TransformContext): string | null | undefined {
  const first = call.arguments[0];
  if (first === undefined) return undefined;
  if (first.type === "SpreadElement") return null;
  const text = textOf(first, ctx);
  if (text === null) return undefined;
  return text.type === "Literal" && typeof text.value === "string" ? text.value : null;
}

/**
 * The first argument is none, a factory or a prefab: the call surely gives no name. For a
 * definer, an object, a list or a number is no name either.
 */
function surelyUnnamed(
  call: CallExpression,
  topLevel: ReadonlySet<VariableDeclaration>,
  ctx: TransformContext,
): boolean {
  const first = call.arguments[0];
  if (first === undefined) return true;
  if (first.type === "SpreadElement") return false;
  const value = unwrap(first);
  if (value.type === "Identifier") {
    return ctx.importedPrefabs.has(value.name) || isPrefabConst(value.name, topLevel, ctx);
  }
  if (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression") return true;
  if (ctx.definerOf(call) !== null) {
    if (value.type === "ObjectExpression" || value.type === "ArrayExpression") return true;
    if (value.type === "Literal" && typeof value.value === "number") return true;
  }
  return isPrefabCall(value, ctx);
}

/** The call `export default` holds, under any wrapper. */
export function defaultCall(program: Program): CallExpression | null {
  for (const statement of program.body) {
    if (statement.type !== "ExportDefaultDeclaration") continue;
    const value = unwrap(statement.declaration);
    return value.type === "CallExpression" ? value : null;
  }
  return null;
}

/** `export default` of a call that takes a name, wrapped or not, when it surely gives none. */
export function unnamedDefault(program: Program, ctx: TransformContext): CallExpression | null {
  const call = defaultCall(program);
  if (call === null || !takesBindingName(call, ctx)) return null;
  return surelyUnnamed(call, topLevelVariableDeclarations(program), ctx) ? call : null;
}

export function* namedDeclarators(
  program: Program,
  ctx: TransformContext,
  callee: GwenCallee | readonly GwenCallee[],
  kind?: VariableDeclaration["kind"],
): Generator<NamedDeclarator> {
  const found: NamedDeclarator[] = [];
  const topLevel = topLevelVariableDeclarations(program);
  const wanted: readonly GwenCallee[] = typeof callee === "string" ? [callee] : callee;
  walk(program, {
    enter(node) {
      if (node.type !== "VariableDeclaration") return;
      if (kind !== undefined && node.kind !== kind) return;
      for (const declarator of node.declarations) {
        const id = declarator.id;
        const init = declarator.init;
        if (id.type !== "Identifier") continue;
        if (init === null) continue;
        const call = unwrap(init);
        if (call.type !== "CallExpression") continue;
        const resolved = ctx.resolveCallee(call);
        if (resolved === null || !wanted.includes(resolved)) continue;
        const wrapped = call !== init;
        if (wrapped) {
          if (!takesBindingName(call, ctx) || !topLevel.has(node)) continue;
          if (!surelyUnnamed(call, topLevel, ctx)) continue;
        }
        found.push({
          name: id.name,
          declaration: node,
          declarator,
          call,
          wrapped,
        });
      }
    },
  });
  for (const item of found) yield item;
}
