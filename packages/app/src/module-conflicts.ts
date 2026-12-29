/**
 * @file What the game does about modules that disagree (Node.js only): the line that settles two of
 * them, and the items of their lists that the game's own list drops.
 */

import { isDeepStrictEqual } from "node:util";
import { isPlainRecord, mergeLayers } from "./merge";
import type { Above, Request } from "./module-slots";

/** One option where the list of the game drops items of the lists of modules. */
export interface ReplacedList {
  /** Where the game writes the list, `modules.0.modules.<slot>.<option>`. */
  readonly path: string;
  /** Each module that loses items, with those items. */
  readonly lost: readonly { readonly module: string; readonly items: readonly unknown[] }[];
}

/** The order of the entries of `modules` that two requests of the game are written in. */
export function byEntry(a: { readonly path: string }, b: { readonly path: string }): number {
  return Number(a.path.split(".")[1]) - Number(b.path.split(".")[1]);
}

/** `@scope/my-kit` is written `myKit` in the config. */
export function codeName(name: string): string {
  const last = name.split(/[/:]/).at(-1) ?? name;
  const [first = "", ...rest] = last.split(/[^A-Za-z0-9$]+/).filter((word) => word !== "");
  return first + rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
}

function codeKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
}

/** `{ a: { b: ... } }` for the option `a.b`. */
export function codeRecord(keys: readonly string[]): string {
  return keys.reduceRight((inner, key) => `{ ${codeKey(key)}: ${inner} }`, "...");
}

/** The value of the option `keys`. A value that is no record on the way replaces all below it. */
function valueAt(options: unknown, keys: readonly string[]): unknown {
  let value = options;
  for (const key of keys) {
    if (!isPlainRecord(value)) return value;
    value = value[key];
  }
  return value;
}

/** Each list of `options`, with its keys. */
function* lists(
  options: unknown,
  keys: readonly string[] = [],
  seen: Set<unknown> = new Set(),
): Generator<[readonly string[], readonly unknown[]]> {
  if (Array.isArray(options)) yield [keys, options];
  if (!isPlainRecord(options) || seen.has(options)) return;
  seen.add(options);
  for (const [key, value] of Object.entries(options)) yield* lists(value, [...keys, key], seen);
  seen.delete(options);
}

/**
 * The lists the game writes for one module that drop items of the modules. A list that a module
 * above already replaced is not in force, and counts for nothing. `section` is the config section
 * of the module, which wins over `modules`.
 */
export function replacedLists(
  requests: readonly Request[],
  section: { readonly path: string; readonly options: unknown } | undefined,
  above: Above,
): ReplacedList[] {
  const kits = requests.filter((request) => request.by !== undefined);
  const listed = (request: Request) => (request.slotOf === undefined ? 0 : 1);
  const game = requests
    .filter((request) => request.by === undefined)
    .sort((a, b) => listed(a) - listed(b) || byEntry(a, b));
  const written = [...(section === undefined ? [] : [section]), ...game];
  const all = written.reduceRight<unknown>((under, each) => mergeLayers(under, each.options), {});
  return [...lists(all)].flatMap(([keys, items]) => {
    const at = written.find((each) => valueAt(each.options, keys) !== undefined);
    const set = kits.filter((kit) => valueAt(kit.options, keys) !== undefined);
    const inForce = set.filter((kit) => !set.some((high) => above(high, kit)));
    const has = (all: readonly unknown[], item: unknown) =>
      all.some((each) => isDeepStrictEqual(each, item));
    // One module can bring this one twice: the items of its lists are joined.
    const dropped = new Map<string, unknown[]>();
    for (const { by = "", options } of inForce) {
      const list = valueAt(options, keys);
      for (const item of Array.isArray(list) ? list : []) {
        const gone = dropped.get(by) ?? [];
        if (!has(items, item) && !has(gone, item)) dropped.set(by, [...gone, item]);
      }
    }
    const lost = [...dropped].map(([module, gone]) => ({ module, items: gone }));
    return at === undefined || lost.length === 0
      ? []
      : [{ path: [at.path, ...keys].join("."), lost }];
  });
}
