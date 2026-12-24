/** What the save storage fixture gives its page, and what a test keeps there. */
import type { SaveStorage } from "@gwenjs/schema";

declare global {
  var __newStorage: () => SaveStorage;
  var __loaded: boolean | undefined;
  var __kept: SaveStorage | undefined;
}
