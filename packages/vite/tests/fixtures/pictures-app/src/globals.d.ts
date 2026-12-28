/** What the scene of the pictures fixture gives its page. */
import type { GwenEngine } from "@gwenjs/core";
import type { Picture, pictureOf } from "@gwenjs/renderer-core";

declare global {
  var __pictures:
    | {
        readonly engine: GwenEngine;
        /** What each of the ten actors got in its factory. */
        readonly crowd: readonly Picture[];
        /** The picture of `url` on the engine of the game, under the key `key`. */
        ask(url: string, key?: string): Picture;
        readonly pictureOf: typeof pictureOf;
        /** Another engine of the same page, not started. */
        createEngine(): Promise<GwenEngine>;
        /** The `assets` service of the game has `bitmap` for `url` from now on. */
        keep(url: string, bitmap: ImageBitmap): void;
      }
    | undefined;
}
