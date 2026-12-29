/** A number the source writes as arithmetic on number literals: `-500`, `+5`, `2 * 40`. */
import type { Node } from "oxc-parser";
import { unwrapped } from "./scene-options.js";

/**
 * The number an expression gives: a number literal, unary `-` and `+`, and `+ - * /` of two such
 * numbers. `undefined` for anything else: it is not a constant the scan reads.
 */
export function constantNumber(node: Node): number | undefined {
  const inner = unwrapped(node);
  if (inner.type === "Literal") return typeof inner.value === "number" ? inner.value : undefined;
  if (inner.type === "UnaryExpression") {
    const value = constantNumber(inner.argument);
    if (value === undefined) return undefined;
    if (inner.operator === "-") return -value;
    return inner.operator === "+" ? value : undefined;
  }
  if (inner.type !== "BinaryExpression") return undefined;
  const left = constantNumber(inner.left);
  const right = constantNumber(inner.right);
  if (left === undefined || right === undefined) return undefined;
  if (inner.operator === "+") return left + right;
  if (inner.operator === "-") return left - right;
  if (inner.operator === "*") return left * right;
  return inner.operator === "/" ? left / right : undefined;
}
