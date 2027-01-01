/**
 * A `defineScene` that gets the options of the function around it: the parameter itself, or a copy
 * of it (a spread, or `key: p.key`). Read in the module only.
 * The engine keeps the object it gets and reads it later. So the parameter itself must only be
 * read: a member that is not called. A copy is out of reach once made, and a write before it makes
 * `defineScene` throw in a build that left the feature out: only a write seen here counts.
 */
import type { ArrowFunctionExpression, Function as OxcFunction, Node } from "oxc-parser";
import { walk } from "../oxc/index.js";
import type { Held } from "./names.js";
import { isNameOnly } from "./reach.js";
import { calledName, keyName, unwrapped } from "./scene-options.js";

export interface PassedOn {
  /** The top-level binding of the function. `default` for an anonymous default export. */
  readonly binding: string;
  /** The place of the parameter passed on. */
  readonly index: number;
  /** True for the options, or a property of them, that only passes the parameter on. */
  readonly skips: (node: Node) => boolean;
  /** The parameter, given itself and used another way: only a copy of it would be passed on. */
  readonly copy?: string;
}

type Parents = ReadonlyMap<Node, Node>;

/** The node and its parent, above the wrappers that change no value. */
function above(node: Node, parents: Parents): [Node, Node | undefined] {
  const parent = parents.get(node);
  const wraps = parent?.type === "ChainExpression" || (parent && unwrapped(parent) !== parent);
  return parent && wraps ? above(parent, parents) : [node, parent];
}

function isFunction(node: Node): node is OxcFunction | ArrowFunctionExpression {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

/** The top-level binding that is the function `node`. */
function bindingOf(node: Node, parents: Parents): string | undefined {
  const [value, parent] = above(node, parents);
  const outer = parent && parents.get(parent);
  if (node.type === "FunctionDeclaration") {
    const exported =
      parent?.type === "ExportNamedDeclaration" || parent?.type === "ExportDefaultDeclaration";
    const top = exported ? outer : parent;
    return top?.type === "Program" ? (node.id?.name ?? "default") : undefined;
  }
  if (parent?.type === "ExportDefaultDeclaration") return "default";
  if (parent?.type !== "VariableDeclarator" || parent.init !== value) return undefined;
  const statement = outer && parents.get(outer);
  // An export of a TypeScript namespace is not one of the module.
  const top = statement?.type === "ExportNamedDeclaration" ? parents.get(statement) : statement;
  return top?.type === "Program" && parent.id.type === "Identifier" ? parent.id.name : undefined;
}

/**
 * What the doubts of the `defineScene` call say of the top-level function that holds it.
 * `calls`: the ones of the module read so far, by call.
 */
export function heldBy(
  call: Node,
  parents: Parents,
  calls: Map<Node, Held>,
  passed?: PassedOn,
): Held | undefined {
  for (let at = parents.get(call); at !== undefined; at = parents.get(at)) {
    const binding = isFunction(at) ? bindingOf(at, parents) : undefined;
    if (binding === undefined) continue;
    const nth = [...calls.values()].filter((one) => one.binding === binding).length;
    const copy =
      passed?.copy === undefined ? undefined : { name: passed.copy, index: passed.index };
    const held = calls.get(call) ?? { binding, nth, ...(copy && { copy }) };
    calls.set(call, held);
    return held;
  }
  return undefined;
}

/** True when `node` is written: assigned, declared again, deleted or the target of a pattern. */
function isWritten(node: Node, parents: Parents): boolean {
  const [value, parent] = above(node, parents);
  switch (parent?.type) {
    case "AssignmentExpression":
    case "AssignmentPattern":
    case "ForInStatement":
    case "ForOfStatement":
      return parent.left === value;
    case "UpdateExpression":
    case "ArrayPattern":
    case "RestElement":
    case "FunctionDeclaration":
      return true;
    case "VariableDeclarator":
      return parent.id === value;
    case "UnaryExpression":
      return parent.operator === "delete";
    case "Property":
      return parent.value === value && parents.get(parent)?.type === "ObjectPattern";
    default:
      return false;
  }
}

/**
 * True when the reference `node` leaves the parameter as it was: nothing is written through it.
 * `strict`, for the parameter given itself: it is a member read that is not called.
 */
function isRead(node: Node, parents: Parents, strict: boolean): boolean {
  let [value, parent] = above(node, parents);
  if (strict) {
    if (parent?.type !== "MemberExpression" || parent.object !== value) return false;
    const [callee, user] = above(parent, parents);
    const called = user?.type === "CallExpression" || user?.type === "NewExpression";
    if (called && user.callee === callee) return false;
    if (user?.type === "TaggedTemplateExpression" && user.tag === callee) return false;
  }
  while (parent?.type === "MemberExpression" && parent.object === value) {
    [value, parent] = above(parent, parents);
  }
  return !isWritten(value, parents);
}

/** The one name of `found` that is a parameter of the function. */
function only(found: readonly (string | null)[], params: readonly string[]): string | undefined {
  const names = new Set(found.filter((name) => name !== null && params.includes(name)));
  const [name] = names;
  return names.size === 1 && name !== null ? name : undefined;
}

/** True when `name` is another thing in `node`: its `catch`, its own name, a class of a block. */
function shadows(node: Node, name: string): boolean {
  const named = node.type === "ClassExpression" || node.type === "FunctionExpression";
  const given = node.type === "CatchClause" ? node.param : named ? node.id : null;
  if (given?.type === "Identifier") return given.name === name;
  const body = "body" in node && Array.isArray(node.body) ? node.body : [];
  const held = node.type === "SwitchStatement" ? node.cases.flatMap((one) => one.consequent) : body;
  return held.some((one) => one.type === "ClassDeclaration" && one.id?.name === name);
}

/** `p` of `key: p.key`. */
function sameKey(property: Node): string | null {
  if (property.type !== "Property" || property.kind !== "init") return null;
  const value = unwrapped(property.value);
  const key = keyName(property);
  if (value.type !== "MemberExpression" || key === null || calledName(value) !== key) return null;
  const object = unwrapped(value.object);
  return object.type === "Identifier" ? object.name : null;
}

function spreadName(property: Node): string | null {
  if (property.type !== "SpreadElement") return null;
  const value = unwrapped(property.argument);
  return value.type === "Identifier" ? value.name : null;
}

/** What the `defineScene` call passes on, when the parameter is only read besides. */
export function passedOn(call: Node, parents: Parents): PassedOn | undefined {
  if (call.type !== "CallExpression") return undefined;
  const third = call.arguments[2];
  let around = parents.get(call);
  while (around !== undefined && !isFunction(around)) around = parents.get(around);
  if (third === undefined || third.type === "SpreadElement" || around === undefined) {
    return undefined;
  }
  const binding = bindingOf(around, parents);
  const params = around.params.map((one) => (one.type === "Identifier" ? one.name : ""));
  const options = unwrapped(third);
  let name = options.type === "Identifier" ? options.name : undefined;
  if (options.type === "ObjectExpression") {
    const spreads = options.properties.map(spreadName);
    const found = spreads.some((one) => one !== null) ? spreads : options.properties.map(sameKey);
    name = only(found, params);
  }
  const at = name === undefined ? -1 : params.indexOf(name);
  if (binding === undefined || name === undefined || at < 0) return undefined;
  // The `this` of TypeScript is no argument.
  const index = params[0] === "this" ? at - 1 : at;

  const param = around.params[at];
  const whole = options.type === "Identifier" ? options : undefined;
  // A function expression that names itself can call itself with anything.
  const own = around.type === "FunctionExpression" ? around.id?.name : undefined;
  let kept = true;
  /** False once the parameter given itself is not only read by its members. */
  let itself = true;
  /** Beside the call: what is done to `name` in them is not done to the parameter. */
  const aside: Node[] = [];
  walk(around, {
    enter(node, parent) {
      if (node.type === "CallExpression" && calledName(unwrapped(node.callee)) === "eval") {
        kept = false;
      }
      if (shadows(node, name)) {
        // Around the call, what it passes on is not the parameter.
        if (node.start <= call.start && call.end <= node.end) kept = false;
        // The value a `switch` reads is outside its block.
        else if (node.type !== "SwitchStatement") aside.push(node);
      }
      if (node.type !== "Identifier" || node === param || node === whole) return;
      if (parent === null || parent === around || isNameOnly(node, parent)) return;
      if (node.name === "arguments" || node.name === own) kept = false;
      if (node.name !== name || aside.some((one) => one.start <= node.start && node.end <= one.end))
        return;
      if (!isRead(node, parents, false)) kept = false;
      else if (whole !== undefined && !isRead(node, parents, true)) itself = false;
    },
  });
  if (!kept) return undefined;
  const skips = (node: Node): boolean =>
    node === whole || spreadName(node) === name || sameKey(node) === name;
  return { binding, index, skips, ...(itself ? {} : { copy: name }) };
}
