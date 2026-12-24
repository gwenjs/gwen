/** What the scene of the save game fixture gives its page. */
import type { Save } from "@gwenjs/core/store";

declare global {
  var __game: { run: { score: number }; save: Save; hasDefault: boolean } | undefined;
}
