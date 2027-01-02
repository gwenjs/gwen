/** @file The development check of the numbers of a look, for every renderer. */
import { GwenError, type BoxLook, type ImageLook } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";

/** A whole look or the change of a `set`: each field can be absent or `undefined`. */
type CheckedLook = {
  readonly [Field in keyof (BoxLook & ImageLook)]?: (BoxLook & ImageLook)[Field] | undefined;
};

/**
 * Checks the numbers of a look a renderer is about to draw, or of the change of a `set`.
 *
 * In development, these throw `RENDERER:LOOK_INVALID`, with the function, the field and the value:
 * `NaN`, `Infinity` or `-Infinity` in any number, a side of `frame` or of `repeat` that is 0 or
 * negative, and a negative `w` or `h` of a picture (`flipX` and `flipY` mirror it). Everything else
 * is taken: a `w` or `h` of 0, a negative side of a box, and a field not given or `undefined`.
 *
 * A renderer calls it before it changes the look, so a refused `set` changes nothing. In production
 * it does nothing.
 *
 * @throws {GwenError} `RENDERER:LOOK_INVALID`, in development only.
 */
export function checkLook(composable: "useBox" | "useImage", look: CheckedLook): void {
  if (__GWEN_DEV__) {
    // Read by index: to destructure an array walks an iterator, for each `set`.
    const { w, h, anchor, order, opacity, frame, repeat } = look;
    checkNumber(composable, "w", w);
    checkNumber(composable, "h", h);
    if (composable === "useImage") {
      if (w !== undefined && w < 0) {
        refuse(composable, "w", w, "A picture has no negative side: mirror it with flipX.");
      }
      if (h !== undefined && h < 0) {
        refuse(composable, "h", h, "A picture has no negative side: mirror it with flipY.");
      }
    }
    if (anchor !== undefined) {
      checkNumber(composable, "anchor.x", anchor[0]);
      checkNumber(composable, "anchor.y", anchor[1]);
    }
    checkNumber(composable, "order", order);
    checkNumber(composable, "opacity", opacity);
    if (frame !== undefined) {
      checkNumber(composable, "frame.x", frame[0]);
      checkNumber(composable, "frame.y", frame[1]);
      checkPart(composable, "frame.w", frame[2]);
      checkPart(composable, "frame.h", frame[3]);
    }
    if (repeat !== undefined) {
      checkPart(composable, "repeat.w", repeat[0]);
      checkPart(composable, "repeat.h", repeat[1]);
    }
  }
}

/** Refuses a number that is not finite. */
function checkNumber(composable: string, field: string, value: number | undefined): void {
  if (value === undefined || Number.isFinite(value)) return;
  refuse(composable, field, value, "Give a finite number.");
}

/** Refuses a side of `frame` or of `repeat` that draws nothing. */
function checkPart(composable: string, field: string, value: number): void {
  checkNumber(composable, field, value);
  if (value <= 0) refuse(composable, field, value, "A side of frame or repeat is over 0.");
}

function refuse(composable: string, field: string, value: number, fix: string): never {
  throw new GwenError(
    RendererErrorCodes.LOOK_INVALID,
    `${composable}: ${field} is ${String(value)}. ${fix}`,
  );
}
