/**
 * @file The identical-request compare of the scene navigation queue.
 */

import { isRecord } from "../../utils/guards.js";

/** How deep two params are compared. A deeper value counts as different unless it is the same object. */
const SAME_DEPTH = 3;

/** True for an array or an object made by `{}` or `Object.create(null)`: a value read by its keys. */
function isPlain(value: Record<string, unknown>): boolean {
  if (Array.isArray(value)) return true;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Two params say the same thing: the same value, or plain objects or arrays with the same keys and
 * values, {@link SAME_DEPTH} levels deep. Nothing is serialised: a `bigint` entity id and a cyclic
 * object are compared like any other value.
 */
export function sameParams(a: unknown, b: unknown, depth: number = SAME_DEPTH): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || !isRecord(a) || !isRecord(b) || !isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!sameParams(a[key], b[key], depth - 1)) return false;
  }
  return true;
}
