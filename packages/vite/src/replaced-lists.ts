/** The warning on the lists of the kits that the game replaces: `GwenApp.replacedLists`. */
import type { GwenApp } from "@gwenjs/app/resolve";
import { formatReceived } from "@gwenjs/schema";

export type ReplacedLists = GwenApp["replacedLists"];

/** One warning for each replaced list: its path in the game, then every item that each kit loses. */
export function replacedListWarnings(lists: ReplacedLists): string[] {
  return lists.map(({ path, lost }) => {
    const head = `[gwen-vite] ${path} replaces a list of a kit. A list is replaced, never merged: write there the items you want to keep.`;
    const kits = lost.map(({ module, items }) => {
      const named = items.map((item) => formatReceived(item)).join(", ");
      return `  "${module}" loses: ${named}`;
    });
    return [head, ...kits].join("\n");
  });
}
