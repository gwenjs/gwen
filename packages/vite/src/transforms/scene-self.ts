/**
 * The `onEnter` a `defineScene` factory reads from its argument: `self.onEnter(...)`, or a name
 * destructured from it. Followed by scope, never by name. In doubt, the answer is no.
 */

import type { CallExpression, Node, Program } from "oxc-parser";
import type { ScopeTrackerNode } from "oxc-walker";
import { walk } from "../oxc/index.js";
import type { TransformContext } from "../pipeline/types.js";

type Name = Extract<Node, { type: "Identifier" }>;

interface Scenes {
  readonly factories: ReadonlySet<Node>;
  /** The bindings the module writes again, or writes a member of. */
  readonly written: ReadonlySet<ScopeTrackerNode>;
}

/** Whether `pattern` binds `name` to the `onEnter` of what it takes apart. */
function takesEnter(pattern: Node, name: string): boolean {
  if (pattern.type !== "ObjectPattern") return false;
  return pattern.properties.some(
    (property) =>
      property.type === "Property" &&
      !property.computed &&
      property.key.type === "Identifier" &&
      property.key.name === "onEnter" &&
      property.value.type === "Identifier" &&
      property.value.name === name,
  );
}

/** Whether `node` only names a property, and refers to nothing. */
function isPropertyName(node: Node, parent: Node | null): boolean {
  if (parent?.type === "MemberExpression") return parent.property === node && !parent.computed;
  return (
    parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand
  );
}

/** Every name a write holds: more than it changes, which only says no more often. */
function namesIn(target: Node): readonly Name[] {
  const found: Name[] = [];
  walk(target, {
    enter(node, parent) {
      if (node.type === "Identifier" && !isPropertyName(node, parent)) found.push(node);
    },
  });
  return found;
}

function writeTarget(node: Node): Node | undefined {
  if (node.type === "AssignmentExpression" || node.type === "ForOfStatement") return node.left;
  if (node.type === "ForInStatement") return node.left;
  return node.type === "UpdateExpression" ? node.argument : undefined;
}

/** The function a name stands for: a `function` declaration, or a `const` that holds a function. */
function namedFunction(bound: ScopeTrackerNode) {
  if (bound.type === "Function") {
    const fn = bound.node;
    return fn.type === "FunctionDeclaration" ? { fn, id: fn.id, declaration: fn } : undefined;
  }
  if (bound.type !== "Variable" || bound.variableNode.kind !== "const") return undefined;
  const fn = bound.variableNode.declarations.find(({ id }) => id === bound.node)?.init;
  if (fn?.type !== "ArrowFunctionExpression" && fn?.type !== "FunctionExpression") return undefined;
  return { fn, id: bound.node, declaration: bound.variableNode };
}

/**
 * The scene factories of the module: written in place in `defineScene`, or given to it by a name
 * that is not exported and is used for nothing else.
 */
function readScenes(program: Program, ctx: TransformContext): Scenes {
  const factories = new Set<Node>();
  const written = new Set<ScopeTrackerNode>();
  const given = new Set<Name>();
  const names: Name[] = [];
  const exported = new Set<Node | null>();
  walk(program, {
    enter(node, parent) {
      if (node.type === "Identifier" && !isPropertyName(node, parent)) names.push(node);
      if (node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") {
        exported.add(node.declaration);
      }
      const target = writeTarget(node);
      for (const name of target === undefined ? [] : namesIn(target)) {
        const bound = ctx.bindingOf(name);
        if (bound !== null) written.add(bound);
      }
      if (node.type !== "CallExpression" || ctx.resolveCallee(node) !== "defineScene") return;
      // A definer's arguments are its own: the second one is no factory of GWEN.
      if (ctx.definerOf(node) !== null) return;
      const factory = node.arguments[1];
      if (factory?.type === "Identifier") given.add(factory);
      else if (factory !== undefined) factories.add(factory);
    },
  });
  for (const use of given) {
    const bound = ctx.bindingOf(use);
    const named = bound === null ? undefined : namedFunction(bound);
    if (named === undefined || exported.has(named.declaration)) continue;
    const otherwise = names.some(
      (name) => name !== named.id && !given.has(name) && ctx.bindingOf(name) === bound,
    );
    if (!otherwise) factories.add(named.fn);
  }
  return { factories, written };
}

/** Answers whether a call is the `onEnter` of the argument of a scene factory. */
export function sceneSelf(
  program: Program,
  ctx: TransformContext,
): (call: CallExpression) => boolean {
  let read: Scenes | undefined;
  const scenes = (): Scenes => (read ??= readScenes(program, ctx));

  /** The declaration of `name`, when nothing writes it again. */
  function keptBinding(name: Name): ScopeTrackerNode | undefined {
    const bound = ctx.bindingOf(name);
    return bound === null || scenes().written.has(bound) ? undefined : bound;
  }

  /** The first parameter of the scene factory `name` is a parameter of. */
  function sceneParam(name: Name): Node | undefined {
    const bound = keptBinding(name);
    if (bound?.type !== "FunctionParam" || !scenes().factories.has(bound.fnNode)) return undefined;
    return bound.fnNode.params[0];
  }

  /** A default or a rest parameter is no name: `defineScene` then gives no argument. */
  function isSelf(node: Node): boolean {
    if (node.type !== "Identifier") return false;
    const first = sceneParam(node);
    return first?.type === "Identifier" && first.name === node.name;
  }

  /** Whether `callee` is the `onEnter` taken from the argument, by the parameter or a `const`. */
  function isTaken(callee: Name): boolean {
    const first = sceneParam(callee);
    if (first !== undefined) return takesEnter(first, callee.name);
    const bound = keptBinding(callee);
    if (bound?.type !== "Variable" || bound.variableNode.kind !== "const") return false;
    return bound.variableNode.declarations.some(
      ({ id, init }) => init !== null && takesEnter(id, callee.name) && isSelf(init),
    );
  }

  return ({ callee, optional }) => {
    if (optional) return false;
    if (callee.type === "Identifier") return isTaken(callee);
    if (callee.type !== "MemberExpression" || callee.optional || callee.computed) return false;
    const { object, property } = callee;
    return property.type === "Identifier" && property.name === "onEnter" && isSelf(object);
  };
}
