/** @file The history of one engine: the scenes entered by `replace` and `push`, last one on top. */

import type { GwenSceneName } from "@gwenjs/schema";

/** How many entries the history holds at most; a `push` past it drops the oldest. */
export const MAX_HISTORY = 32;

/** A scene entered and the params it got. The top entry is the scene in place, or the one lost. */
export interface Entry {
  readonly name: GwenSceneName;
  readonly params: Record<string, unknown> | undefined;
}

/** How a scene that is in changes the history: it takes the top entry, empties first, or adds one. */
export type HistoryMove = "replace" | "clear" | "push" | "back";

/** Record that `entry` is in, by `move`. `back` drops the entry it left and the one it re-enters. */
export function commitMove(history: Entry[], move: HistoryMove, entry: Entry): void {
  if (move === "clear") history.length = 0;
  if (move === "back") history.pop();
  if (move === "back" || move === "replace") history.pop();
  history.push(entry);
  if (history.length > MAX_HISTORY) history.shift();
}

/** What `back` enters: the entry below the top, or the top again when no scene is in place. */
export function backTarget(
  history: readonly Entry[],
  inPlace: boolean,
): { readonly entry: Entry; readonly move: HistoryMove } | undefined {
  const last = history[history.length - 1];
  if (last === undefined) return undefined;
  if (!inPlace) return { entry: last, move: "replace" };
  const below = history[history.length - 2];
  return below === undefined ? undefined : { entry: below, move: "back" };
}
