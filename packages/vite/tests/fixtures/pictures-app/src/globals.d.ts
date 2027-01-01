/** What the scene of the pictures fixture gives its page. */
import type { GwenEngine } from "@gwenjs/core";
import type { forgetPicture, isSvgPicture, Picture, pictureOf } from "@gwenjs/renderer-core";

declare global {
  var __pictures:
    | {
        readonly engine: GwenEngine;
        /** What each of the ten actors got in its factory. */
        readonly crowd: readonly Picture[];
        /** The urls of the imports of `badge.svg`: plain, then as a file. */
        readonly badges: readonly string[];
        /** The picture of `url` on the engine of the game, under the key `key`. */
        ask(url: string, key?: string): Picture;
        readonly pictureOf: typeof pictureOf;
        readonly forgetPicture: typeof forgetPicture;
        readonly isSvgPicture: typeof isSvgPicture;
        /** What a renderer plugin gets when it asks in its `setup`, with the engine given there. */
        askInSetup(url: string): Promise<Picture | undefined>;
        /** Another engine of the same page, not started. */
        createEngine(): Promise<GwenEngine>;
      }
    | undefined;
}
