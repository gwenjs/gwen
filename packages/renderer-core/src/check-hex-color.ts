/**
 * @file The development check of a colour, for every renderer.
 */
import { GwenError } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";

/**
 * Checks a colour a renderer is about to draw.
 *
 * In development, a text that is not `#rgb` or `#rrggbb` throws `RENDERER:COLOR_INVALID`, with the
 * colour received and the two forms. It is for every renderer: a value typed `BoxLook` or
 * `HexColor` first is checked for its `#` only by the types.
 *
 * In production it does nothing and adds no byte to a game.
 *
 * @throws {GwenError} `RENDERER:COLOR_INVALID`, in development only.
 */
export function checkHexColor(color: string): void {
  if (__GWEN_DEV__) {
    if (/^#(?:[\da-f]{3}){1,2}$/i.test(color)) return;
    throw new GwenError(
      RendererErrorCodes.COLOR_INVALID,
      `"${color}" is not a colour. Write #rgb or #rrggbb.`,
    );
  }
}
