/** The two pictures of the drawing cases, and what a look of one must show. */
import type { AssetRef, ImageLook } from "@gwenjs/schema";
import type { Rgb } from "./cases.js";

/** A picture of 4 by 2 squares, each of one colour of `COLOURS`. */
export interface Sheet extends AssetRef<"image"> {
  /** The side of one square, in pixels of the file. */
  readonly block: number;
}

/** A look of one of these pictures. */
export interface PictureLook extends ImageLook {
  readonly image: Sheet;
}

// prettier-ignore
const COLOURS: readonly (readonly Rgb[])[] = [
  [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]],
  [[0, 255, 255], [255, 0, 255], [0, 0, 0], [255, 128, 0]],
];

const sheet = (key: string, block: number, data: string): Sheet => ({
  kind: "image",
  key,
  block,
  url: `data:image/png;base64,${data}`,
});
/** 4 by 2 pixels. */
export const TINY = sheet(
  "drawing-tiny",
  1,
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAFUlEQVR42mP4z8DAAMb/YSSYbmAAAIaUCnfbCLVGAAAAAElFTkSuQmCC",
);
/** 40 by 20 pixels. */
export const SHEET = sheet(
  "drawing-sheet",
  10,
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAANUlEQVR42u3NsQ0AMAwCwR/dmxN5AQqnfUSH0BEo5WNOKEVYWFj4DFP3+t13SaZVWFhY+Aw/rcoWVfYv/0oAAAAASUVORK5CYII=",
);
export const PICTURES: readonly Sheet[] = [TINY, SHEET];

/** What a look of a picture shows in its box. */
export interface Paint {
  readonly sheet: Sheet;
  readonly frame: readonly [x: number, y: number, w: number, h: number];
  /** The size of one copy of the frame: that of the box without `repeat`. */
  readonly copy: readonly [w: number, h: number];
}

/** The size of the box of `look` and what it shows there, by the rules of `ImageLook`. */
export function pictureOf({ image, frame: given, repeat, w: wide, h: high }: PictureLook) {
  const frame: Paint["frame"] = given ?? [0, 0, 4 * image.block, 2 * image.block];
  const [, , fw, fh] = frame;
  // A side never given is that of one copy with `repeat`, else it keeps the ratio of the frame.
  const [nw, nh] = repeat ?? [fw, fh];
  const w = wide ?? (high === undefined || repeat ? nw : (high * fw) / fh);
  const h = high ?? (wide === undefined || repeat ? nh : (wide * fh) / fw);
  return { w, h, picture: { sheet: image, frame, copy: repeat ?? ([w, h] as const) } };
}

/** The colour of the picture at (u, v) of its box, with hard pixels. */
export function pixelOf({ sheet: { block }, frame, copy }: Paint, u: number, v: number): Rgb {
  const [x, y, fw, fh] = frame;
  const [cw, ch] = copy;
  const column = Math.floor((x + ((u % cw) / cw) * fw) / block);
  const row = Math.floor((y + ((v % ch) / ch) * fh) / block);
  return COLOURS[row]?.[column] ?? [0, 0, 0];
}
