/**
 * @file Structural compare of the params of two navigation requests (DECISIONS 36). `Object.is`
 * first, else arrays and plain objects are walked down to level 3, the params object being level 1.
 * Anything else (Date, Map, class instance) and anything at level 4 is compared by identity, so the
 * walk ends on a cyclic value and never serialises.
 */

import { isRecord } from "../../utils/guards.js";

const MAX_LEVEL = 3;

function isPlain(value: Record<string, unknown>): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function walk(a: unknown, b: unknown, level: number): boolean {
  if (Object.is(a, b)) return true;
  if (level > MAX_LEVEL || !isRecord(a) || !isRecord(b)) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item: unknown, index) => walk(item, b[index], level + 1));
  }
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  const others = Object.keys(b);
  if (keys.length !== others.length) return false;
  return keys.every((key) => others.includes(key) && walk(a[key], b[key], level + 1));
}

/** True when `a` and `b` are the same value, or equal plain values down to level 3. */
export function sameParams(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  return walk(a, b, 1);
}

/** The part of a navigation request that makes two requests the same one. */
interface Ask {
  readonly verb: string;
  readonly name: string;
  readonly params: Record<string, unknown> | undefined;
  readonly clearHistory: boolean;
}

/** True when `a` and `b` ask the same move: same verb, scene, history flag and params. */
export function same(a: Ask, b: Ask): boolean {
  return (
    a.verb === b.verb &&
    a.name === b.name &&
    a.clearHistory === b.clearHistory &&
    sameParams(a.params, b.params)
  );
}
