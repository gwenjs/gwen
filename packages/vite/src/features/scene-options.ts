/**
 * What a `defineScene` call turns on, read from its third argument, and a call of a definer from
 * the argument at its `optionsAt`.
 * An argument the scan cannot read turns every option flag on, marked `doubt`.
 */
import type { Node } from "oxc-parser";
import type { FeatureUse, Held, Tie } from "./names.js";

/** The four scene options a `defineScene` call can turn on. */
export const SCENE_OPTION_FEATURES: readonly string[] = [
  "sceneStack",
  "sceneKeepAlive",
  "sceneGuards",
  "scenePreload",
];

/** One use, at an offset of the module text. */
export interface Found {
  readonly feature: string;
  readonly at: number;
  readonly what: string;
  readonly doubt: boolean;
  /** See `FeatureUse.quiet`. */
  readonly quiet?: true;
  /** See `FeatureUse.silent`. */
  readonly silent?: true;
  /** A doubt on the name itself: a sure use of the feature on the same line replaces it. */
  readonly guess?: boolean;
  /** See `FeatureUse.tie`. */
  readonly tie?: Tie;
  /** See `FeatureUse.held`. */
  readonly held?: Held;
  /** See `FeatureUse.via`. */
  readonly via?: FeatureUse["via"];
}

/** The text of a string literal or of a template with no expression. Null for anything else. */
export function literalKey(node: Node): string | null {
  if (node.type === "Literal") return typeof node.value === "string" ? node.value : null;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/** The name of a function, or of the member that holds it. Null when it is computed from a value. */
export function calledName(node: Node): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type !== "MemberExpression") return null;
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  return literalKey(node.property);
}

/** Parents that read a value and keep nothing of it. */
export const INERT: ReadonlySet<string> = new Set([
  "ExpressionStatement",
  "UnaryExpression",
  "BinaryExpression",
  "IfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

/** Wrappers that give their inner value to their parent unchanged. */
export const WRAPPERS: ReadonlySet<string> = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "ChainExpression",
]);

/** The expression under the wrappers that change no value. */
export function unwrapped(node: Node): Node {
  let inner = node;
  while (
    inner.type === "ParenthesizedExpression" ||
    inner.type === "TSAsExpression" ||
    inner.type === "TSSatisfiesExpression" ||
    inner.type === "TSNonNullExpression" ||
    inner.type === "TSTypeAssertion"
  ) {
    inner = inner.expression;
  }
  return inner;
}

export function isUndefined(node: Node): boolean {
  const value = unwrapped(node);
  if (value.type === "Identifier") return value.name === "undefined";
  return value.type === "UnaryExpression" && value.operator === "void";
}

function isLiteral(node: Node, expected: boolean | null): boolean {
  const value = unwrapped(node);
  return value.type === "Literal" && value.value === expected;
}

/** The four options, on as a doubt, at the start of `node`. */
export function doubts(node: { readonly start: number }, what: string): Found[] {
  return SCENE_OPTION_FEATURES.map((feature) => ({ feature, at: node.start, what, doubt: true }));
}

/** The name of an object key, or null when it is computed from a value. */
export function keyName(property: Node): string | null {
  if (property.type !== "Property") return null;
  if (!property.computed && property.key.type === "Identifier") return property.key.name;
  return literalKey(property.key);
}

const OPTION_FEATURE: Readonly<Record<string, string>> = {
  overlay: "sceneStack",
  keepAlive: "sceneKeepAlive",
  canEnter: "sceneGuards",
  preload: "scenePreload",
};

const OPTION_WHAT: Readonly<Record<string, string>> = {
  overlay: "an overlay scene (`overlay`)",
  keepAlive: "`keepAlive`",
  canEnter: "a `canEnter` guard",
  preload: "a scene `preload`",
};

/**
 * The flags the options of one call turn on: the third argument of `defineScene`, or the one at
 * `at` of a definer the notes name `callee`. `skips`: what only passes on the options of a caller.
 */
export function sceneOptionUses(
  call: Node,
  at = 2,
  callee = "defineScene",
  skips?: (node: Node) => boolean,
): Found[] {
  if (call.type !== "CallExpression") return [];
  const head = call.arguments.slice(0, at + 1);
  const spread = head.find((argument) => argument.type === "SpreadElement");
  if (spread !== undefined) return doubts(spread, `\`${callee}\` arguments from a spread`);
  const argument = head[at];
  if (argument === undefined) return [];
  const options = unwrapped(argument);
  if (isUndefined(options) || isLiteral(options, null) || skips?.(options) === true) return [];
  if (options.type !== "ObjectExpression") {
    return doubts(options, `\`${callee}\` options that are not an object literal`);
  }
  const found: Found[] = [];
  for (const property of options.properties) {
    if (skips?.(property) === true) continue;
    if (property.type === "SpreadElement") {
      return doubts(property, `\`${callee}\` options from a spread`);
    }
    const name = keyName(property);
    if (name === null) return doubts(property, `a \`${callee}\` option with a computed key`);
    const feature = OPTION_FEATURE[name];
    const what = OPTION_WHAT[name];
    if (feature === undefined || what === undefined) continue;
    // The engine reads `keepAlive === true`, and `!== undefined` for the three others.
    if (isUndefined(property.value) || (name === "keepAlive" && isLiteral(property.value, false))) {
      continue;
    }
    found.push({ feature, at: property.start, what, doubt: false });
  }
  return found;
}
