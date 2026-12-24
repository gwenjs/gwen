/** @file A save as JSON: `NaN` and `±Infinity` are `{"$num":…}`, a game key `$num` gains a `$`. */
import { isRecord } from "./state.js";

const MARKED = /^\$+num$/;

/** `value` with `rename` over its mark-like keys; `value` itself when it has none. */
function renamed(value: Record<string, unknown>, rename: (key: string) => string): object {
  if (!Object.keys(value).some((key) => MARKED.test(key))) return value;
  const entries = Object.entries(value);
  return Object.fromEntries(entries.map(([k, v]) => [MARKED.test(k) ? rename(k) : k, v]));
}

function encode(_key: string, value: unknown): unknown {
  if (typeof value === "number" && !Number.isFinite(value)) return { $num: String(value) };
  return isRecord(value) ? renamed(value, (key) => `$${key}`) : value;
}

/** Runs from the leaves up. `undefined` drops the key: a `__proto__` one is never kept. */
function decode(key: string, value: unknown): unknown {
  if (key === "__proto__") return undefined;
  if (!isRecord(value)) return value;
  const mark = value["$num"];
  const alone = typeof mark === "string" && Object.keys(value).length === 1;
  if (alone && ["NaN", "Infinity", "-Infinity"].includes(mark)) return Number(mark);
  return renamed(value, (name) => name.slice(1));
}

export const toSaveText = (version: number, stores: object): string =>
  JSON.stringify({ version, stores }, encode);

/** The save `text` holds, or `undefined` when it is not JSON or not the shape of a save. */
export function readSaveText(text: string) {
  try {
    const parsed: unknown = JSON.parse(text, decode);
    if (!isRecord(parsed)) return undefined;
    const { version, stores } = parsed;
    if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return undefined;
    return isRecord(stores) ? { version, stores } : undefined;
  } catch {
    return undefined;
  }
}
