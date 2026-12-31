/**
 * The value an expression of the source writes, and the node of each of its parts.
 * Nothing of the game runs. One part that is not read makes the whole value unread.
 */

import type {
  ArrayExpression,
  BinaryExpression,
  Node,
  ObjectExpression,
  ObjectProperty,
  PrivateInExpression,
  UnaryExpression,
} from "oxc-parser";
import { literalKey, unwrapped } from "../features/scene-options.js";
import type { TransformContext } from "./types.js";

/** Keys from the expression down to one part: `["blocks", 3, "h"]`. */
export type ConstantPath = readonly (string | number)[];

export type ConstantValue =
  | {
      readonly ok: true;
      readonly value: unknown;
      /**
       * The node that writes the part at `path`, under its wrappers. For a value given by a
       * `const`, the name used. For a path that is not there, the nearest parent that is.
       */
      nodeAt(path: ConstantPath): Node;
    }
  | {
      readonly ok: false;
      /** The first part that is not read, under its wrappers. */
      readonly node: Node;
      readonly why: string;
    };

/** Items, properties, operands and `const` hops below the expression. */
const MAX_STEPS = 500;
const TOO_DEEP = `more than ${MAX_STEPS} steps down`;

interface Read {
  readonly ok: true;
  readonly value: unknown;
  /** The most steps below the node: a `const` read once still counts them at each use. */
  readonly steps: number;
}

interface Unread {
  readonly ok: false;
  readonly node: Node;
  readonly why: string;
  /** The first reason, without the `const` names that led to it. */
  readonly cause: string;
}

type Outcome = Read | Unread;

interface Session {
  readonly bindingOf: TransformContext["bindingOf"];
  /** The `const` values already read, by the offset of the declarator. */
  readonly known: Map<number, Read>;
  /** The declarators entered: one that is not yet known leads to itself. */
  readonly entered: Set<number>;
}

function unread(node: Node, why: string): Unread {
  return { ok: false, node, why, cause: why };
}

function scalar(value: unknown): Read {
  return { ok: true, value, steps: 0 };
}

/** The text of a key that is not computed. Null for a bigint. */
function keyText(key: Node): string | null {
  if (key.type === "Identifier") return key.name;
  if (key.type !== "Literal") return null;
  if (typeof key.value === "string" || typeof key.value === "number") return String(key.value);
  return null;
}

function operatorCause(operator: string): string {
  return `the operator \`${operator}\``;
}

function notANumber(operator: string): string {
  return `\`${operator}\` on a value that is not a number`;
}

/** Why an expression of another kind is not read. */
function causeOf(node: Node): string {
  if (node.type === "ChainExpression") return causeOf(unwrapped(node.expression));
  if (node.type === "CallExpression") return "a call";
  if (node.type === "MemberExpression") return "a member";
  if (node.type === "ConditionalExpression") return operatorCause("?:");
  if (node.type === "LogicalExpression") return operatorCause(node.operator);
  if (node.type === "SpreadElement") return "a spread";
  return "an expression that is not a constant";
}

function readArray(session: Session, node: ArrayExpression, depth: number): Outcome {
  const value: unknown[] = [];
  let steps = 0;
  for (const element of node.elements) {
    if (element === null) return unread(node, "a hole");
    const item = read(session, element, depth + 1);
    if (!item.ok) return item;
    value.push(item.value);
    steps = Math.max(steps, item.steps + 1);
  }
  return { ok: true, value, steps };
}

/** The key a property writes, or why the reader does not take it. */
function propertyKey(property: ObjectProperty): string | Unread {
  if (property.kind === "get") return unread(property, "a getter");
  if (property.kind === "set") return unread(property, "a setter");
  if (property.method) return unread(property, "a method");
  if (property.computed) return unread(property, "a computed key");
  const key = keyText(property.key);
  if (key === null) return unread(property, "a bigint key");
  return key === "__proto__" ? unread(property, "`__proto__`") : key;
}

function readObject(session: Session, node: ObjectExpression, depth: number): Outcome {
  const entries: [string, unknown][] = [];
  let steps = 0;
  for (const property of node.properties) {
    if (property.type === "SpreadElement") return unread(property, "a spread");
    const key = propertyKey(property);
    if (typeof key !== "string") return key;
    const held = read(session, property.value, depth + 1);
    if (!held.ok) return held;
    entries.push([key, held.value]);
    steps = Math.max(steps, held.steps + 1);
  }
  return { ok: true, value: Object.fromEntries(entries), steps };
}

function readUnary(session: Session, node: UnaryExpression, depth: number): Outcome {
  const { operator } = node;
  if (operator !== "-" && operator !== "+" && operator !== "!") {
    return unread(node, operatorCause(operator));
  }
  const argument = read(session, node.argument, depth + 1);
  if (!argument.ok) return argument;
  const steps = argument.steps + 1;
  if (operator === "!") return { ok: true, value: !argument.value, steps };
  if (typeof argument.value !== "number") return unread(node, notANumber(operator));
  return { ok: true, value: operator === "-" ? -argument.value : argument.value, steps };
}

function arithmetic(operator: "+" | "-" | "*" | "/", left: number, right: number): number {
  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  return operator === "*" ? left * right : left / right;
}

function readBinary(
  session: Session,
  node: BinaryExpression | PrivateInExpression,
  depth: number,
): Outcome {
  const { operator } = node;
  if (operator !== "+" && operator !== "-" && operator !== "*" && operator !== "/") {
    return unread(node, operatorCause(operator));
  }
  const left = read(session, node.left, depth + 1);
  if (!left.ok) return left;
  const right = read(session, node.right, depth + 1);
  if (!right.ok) return right;
  if (typeof left.value !== "number" || typeof right.value !== "number") {
    return unread(node, notANumber(operator));
  }
  const value = arithmetic(operator, left.value, right.value);
  return { ok: true, value, steps: Math.max(left.steps, right.steps) + 1 };
}

/** A name stands for the value of a `const` of the file that holds no array and no object. */
function readName(
  session: Session,
  use: Extract<Node, { type: "Identifier" }>,
  depth: number,
): Outcome {
  const { name } = use;
  const declaration = session.bindingOf(use);
  if (declaration === null && name === "undefined") return scalar(undefined);
  const refused = (reason: string): Unread => unread(use, `\`${name}\`, ${reason}`);
  if (declaration === null) return refused("not a `const` of this file");
  if (declaration.type === "Import") return refused("an import");
  if (declaration.type === "Function") return refused("a function");
  if (declaration.type === "Identifier") return refused("a class");
  if (declaration.type !== "Variable") return refused("a parameter");
  const { kind, declarations } = declaration.variableNode;
  if (kind !== "const") return refused(`a \`${kind}\``);
  const declarator = declarations.find(({ id }) => id.type === "Identifier" && id.name === name);
  if (declarator === undefined) return refused("a destructured name");
  if (declarator.init === null) return refused("a `const` with no value");
  const init = unwrapped(declarator.init);
  // The game can change an array or an object before the call.
  if (init.type === "ArrayExpression") return refused("a `const` that holds an array");
  if (init.type === "ObjectExpression") return refused("a `const` that holds an object");

  const through = (cause: string): Unread => ({
    ...refused(`a \`const\` whose value is not read: ${cause}`),
    cause,
  });
  const known = session.known.get(declarator.start);
  if (known !== undefined) return depth + known.steps > MAX_STEPS ? through(TOO_DEEP) : known;
  if (session.entered.has(declarator.start)) return refused("a `const` that leads to itself");
  session.entered.add(declarator.start);
  const held = read(session, init, depth + 1);
  if (!held.ok) return through(held.cause);
  if (held.value === undefined) return refused("a `const` that holds `undefined`");
  const hop: Read = { ok: true, value: held.value, steps: held.steps + 1 };
  session.known.set(declarator.start, hop);
  return hop;
}

function read(session: Session, written: Node, depth: number): Outcome {
  const node = unwrapped(written);
  if (depth > MAX_STEPS) return unread(node, TOO_DEEP);
  if (node.type === "Literal") {
    if ("regex" in node) return unread(node, "a regex");
    return "bigint" in node ? unread(node, "a bigint") : scalar(node.value);
  }
  if (node.type === "TemplateLiteral") {
    const text = literalKey(node);
    return text === null ? unread(node, "a template with an expression") : scalar(text);
  }
  if (node.type === "Identifier") return readName(session, node, depth);
  if (node.type === "ArrayExpression") return readArray(session, node, depth);
  if (node.type === "ObjectExpression") return readObject(session, node, depth);
  if (node.type === "UnaryExpression") return readUnary(session, node, depth);
  if (node.type === "BinaryExpression") return readBinary(session, node, depth);
  return unread(node, causeOf(node));
}

/** The node written at one key of a node. */
function childAt(node: Node, part: string | number): Node | undefined {
  const key = String(part);
  if (node.type === "ArrayExpression") {
    const index = Number(part);
    return String(index) === key ? (node.elements[index] ?? undefined) : undefined;
  }
  if (node.type !== "ObjectExpression") return undefined;
  // The last property of a key wins, as in JavaScript.
  for (let at = node.properties.length - 1; at >= 0; at -= 1) {
    const property = node.properties[at];
    if (property?.type === "Property" && keyText(property.key) === key) return property.value;
  }
  return undefined;
}

function nodeAt(expression: Node, path: ConstantPath): Node {
  let node = unwrapped(expression);
  for (const part of path) {
    const child = childAt(node, part);
    if (child === undefined) return node;
    node = unwrapped(child);
  }
  return node;
}

/**
 * Reads the value of `expression`: literals, arrays, objects, unary `-`, `+`, `!`, the
 * arithmetic of two numbers, and the `const` names of the file that hold a number, a string,
 * a boolean or `null`. It runs nothing and never throws.
 *
 * Known limits of `bindingOf`, which can give a wrong value:
 * - a parameter property (`constructor(private h: number)`) is not seen;
 * - a `const` of a `switch` case without braces, or of a `namespace`, `global` or `module`
 *   block, is still seen after it;
 * - a `var` or an `enum` named `undefined` reads as `undefined`.
 */
export function constantValue(
  expression: Node,
  bindingOf: TransformContext["bindingOf"],
): ConstantValue {
  const session: Session = { bindingOf, known: new Map(), entered: new Set() };
  const found = read(session, expression, 0);
  if (!found.ok) return { ok: false, node: found.node, why: found.why };
  return { ok: true, value: found.value, nodeAt: (path) => nodeAt(expression, path) };
}
