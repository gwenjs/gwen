/** A `call` rule with no `option`: one argument of the call is compared with a value. */
import type { CallExpression, Node } from "oxc-parser";
import { constantNumber } from "./constant-number.js";
import { literalKey, unwrapped } from "./scene-options.js";

type Value = string | number | boolean;

interface ArgumentRule {
  readonly call: string;
  readonly argument: number;
  readonly value: Value;
}

/** The call of a use, as a build note writes it: `defineAsset(_, "image")`. */
export function argumentWritten({ call, argument, value }: ArgumentRule): string {
  return `${call}(${"_, ".repeat(argument)}${JSON.stringify(value)})`;
}

/** The value an argument writes: a string, a boolean or a constant number. Else `undefined`. */
function written(node: Node): Value | undefined {
  const inner = unwrapped(node);
  const text = literalKey(inner);
  if (text !== null) return text;
  if (inner.type === "Literal" && typeof inner.value === "boolean") return inner.value;
  return constantNumber(inner);
}

/**
 * `"sure"`: the argument of the rule writes its value. `"no"`: another value, or no argument.
 * Any other result is why the call is a doubt.
 */
export function argumentRead(
  call: CallExpression,
  { argument, value }: ArgumentRule,
): "sure" | "no" | "arguments from a spread" | "an argument the scan cannot read" {
  const upTo = call.arguments.slice(0, argument + 1);
  if (upTo.some((one) => one.type === "SpreadElement")) return "arguments from a spread";
  const node = call.arguments[argument];
  if (node === undefined) return "no";
  const read = written(node);
  if (read === undefined) return "an argument the scan cannot read";
  return read === value ? "sure" : "no";
}
