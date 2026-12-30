/**
 * @file What `GwenApp.modules` says of one module: the slots it fills, and who gave each of its
 * final options (Node.js only).
 */

import { isDeepStrictEqual } from "node:util";
import { isPlainRecord } from "./merge";
import { byEntry } from "./module-conflicts";
import type { Above, Request, Slot } from "./module-slots";

/** Who writes a value in `modules`: the game, or a module. `at` is where the author writes it. */
export type Writer =
  | { readonly from: "module"; readonly module: string; readonly at: string }
  | { readonly from: "game"; readonly at: string };

/** Who gave one final option, the one at the keys `path`. `at` is where the author writes it. */
export type OptionSource = { readonly path: readonly string[] } & (
  | { readonly from: "default" }
  | Writer
);

/** What the graph knows of one module: who brings it, what it brings and who writes its options. */
export interface Authors {
  readonly broughtBy?: string | undefined;
  readonly brings: ReturnType<typeof bringsOf>;
  readonly requests: readonly Request[];
  /** The config section of a default module, which wins over `modules`. */
  readonly section: { readonly path: string; readonly options: unknown } | undefined;
}

/** The live slots of the module at `path`, in the order of `modules()`. */
export function bringsOf(path: string, slots: readonly Slot[] = []) {
  return slots.map((slot) => ({
    slot: slot.path.slice(`${path}.modules.`.length),
    module: slot.mod.meta.name,
    at: slot.path,
  }));
}

/** Each final value of `value` with its keys: what `mergeLayers` does not merge. */
function* finalValues(
  value: unknown,
  keys: readonly string[] = [],
  seen: Set<unknown> = new Set(),
): Generator<[readonly string[], unknown]> {
  const entries = isPlainRecord(value)
    ? Object.entries(value).filter(([, each]) => each !== undefined)
    : [];
  if (entries.length === 0) {
    if (keys.length > 0) yield [keys, value];
    return;
  }
  if (seen.has(value)) return;
  seen.add(value);
  for (const [key, each] of entries) yield* finalValues(each, [...keys, key], seen);
  seen.delete(value);
}

/** `options` writes `value` at `keys`: that very value, or a record when the value is one. */
function writes(options: unknown, keys: readonly string[], value: unknown): boolean {
  let written = options;
  for (const key of keys) {
    if (!isPlainRecord(written) || !Object.hasOwn(written, key)) return false;
    written = written[key];
  }
  return isPlainRecord(value) ? isPlainRecord(written) : isDeepStrictEqual(written, value);
}

/**
 * One source for each final value of `options`. The section wins, then the game, then a module over
 * the ones it brings, then the defaults. The game writes one value twice: the listed entry, then
 * the order of `modules`. Two modules, neither above: the first in `names`, then its first slot.
 */
export function sourcesOf(
  options: Readonly<Record<string, unknown>>,
  { requests, section }: Authors,
  above: Above,
  names: readonly string[],
): OptionSource[] {
  const listed = (request: Request) => (request.slotOf === undefined ? 0 : 1);
  const game = requests
    .filter((request) => request.by === undefined)
    .sort((a, b) => listed(a) - listed(b) || byEntry(a, b));
  const written = [...(section === undefined ? [] : [section]), ...game];
  const place = ({ by = "" }: Request) => names.indexOf(by);
  const modules = requests
    .filter((request) => request.by !== undefined)
    .sort((a, b) => place(a) - place(b));
  return [...finalValues(options)].map(([path, value]): OptionSource => {
    const at = (writer: string) => `${writer}.${path.join(".")}`;
    const own = written.find((each) => writes(each.options, path, value));
    if (own !== undefined) return { path, from: "game", at: at(own.path) };
    const set = modules.filter((each) => writes(each.options, path, value));
    const kit = set.find((low) => !set.some((high) => above(high, low)));
    if (kit?.by === undefined) return { path, from: "default" };
    return { path, from: "module", module: kit.by, at: at(kit.path) };
  });
}
