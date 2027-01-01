/** The pictures of the drawing cases, and what a look of one must show. */
import type { AssetRef, ImageLook } from "@gwenjs/schema";
import type { Rgb } from "./cases.js";

/** A picture of 4 by 2 squares, each of one colour of `COLOURS`. */
export interface Sheet extends AssetRef<"image"> {
  /** The side of one square, in pixels of the file. */
  readonly block: number;
  /** The same squares in a file that a plain `Image` sizes right: the reference draws it instead. */
  readonly reference?: Sheet;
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
const squares = COLOURS.flatMap((row, y) =>
  row.map(
    (rgb, x) =>
      `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="rgb(${rgb.join()})"/>`,
  ),
);
/** The squares of `SHEET` as an SVG file, with `root` in its root. */
const svgSheet = (key: string, root: string): Sheet => ({
  kind: "image",
  key,
  block: 10,
  url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${root} shape-rendering="crispEdges">${squares.join("")}</svg>`)}`,
  reference: SHEET,
});
/** An SVG that says no size: a `viewBox` of 40 by 20 alone. */
export const SVG_SHEET = svgSheet("drawing-svg", 'viewBox="0 0 40 20"');
/** An SVG that says its size. */
export const SVG_SIZED = svgSheet(
  "drawing-svg-sized",
  'width="40" height="20" viewBox="0 0 40 20"',
);
/**
 * An SVG whose `viewBox` has not the ratio of its size: the file keeps 10 pixels on each side of
 * it, with their squares. A file rewritten with `preserveAspectRatio="none"` loses them.
 */
export const SVG_BANDS = svgSheet(
  "drawing-svg-bands",
  'width="40" height="20" viewBox="10 0 20 20"',
);
export const PICTURES: readonly Sheet[] = [TINY, SHEET, SVG_SHEET, SVG_SIZED, SVG_BANDS];

type Frame = readonly [x: number, y: number, w: number, h: number];

/** What a look of a picture shows in its box. */
export interface Paint {
  readonly sheet: Sheet;
  readonly frame: Frame;
  /** The size of one copy of the frame: that of the box without `repeat`. */
  readonly copy: readonly [w: number, h: number];
  readonly flipX: boolean;
  readonly flipY: boolean;
  readonly tint: Rgb | undefined;
  readonly pixelated: boolean;
}

/** The size of the box of `look` and what it shows there, by the rules of `ImageLook`. */
export function pictureOf(look: PictureLook, tint: Rgb | undefined) {
  const { image, repeat, flipX = false, flipY = false, pixelated = false } = look;
  const frame: Frame = look.frame ?? [0, 0, 4 * image.block, 2 * image.block];
  const [, , fw, fh] = frame;
  // A side never given is that of one copy with `repeat`, else it keeps the ratio of the frame.
  const [nw, nh] = repeat ?? [fw, fh];
  const w = look.w ?? (look.h === undefined || repeat ? nw : (look.h * fw) / fh);
  const h = look.h ?? (look.w === undefined || repeat ? nh : (look.w * fh) / fw);
  const copy = repeat ?? ([w, h] as const);
  return { w, h, picture: { sheet: image, frame, copy, flipX, flipY, tint, pixelated } };
}

/** The point of the file under (u, v) of a box of `w` by `h`. */
function fileAt(paint: Paint, w: number, h: number, u: number, v: number): [number, number] {
  const [x, y, fw, fh] = paint.frame;
  const [cw, ch] = paint.copy;
  return [
    x + (((paint.flipX ? w - u : u) % cw) / cw) * fw,
    y + (((paint.flipY ? h - v : v) % ch) / ch) * fh,
  ];
}

/** The tinted colour of the file at (x, y). */
function texel({ sheet: { block }, tint = [255, 255, 255] }: Paint, x: number, y: number): Rgb {
  const [r, g, b] = COLOURS[Math.floor(y / block)]?.[Math.floor(x / block)] ?? [0, 0, 0];
  const by = (channel: number, factor: number): number => Math.round((channel * factor) / 255);
  return [by(r, tint[0]), by(g, tint[1]), by(b, tint[2])];
}

/** The colour of the picture at (u, v) of its box, with hard pixels. */
export const pixelOf = (paint: Paint, w: number, h: number, u: number, v: number): Rgb =>
  texel(paint, ...fileAt(paint, w, h, u, v));

/** Two texels are far apart in a channel from this difference, of 255. */
const FAR = 150;

/**
 * The rule of a smooth picture: each channel of `rgb` is between those of the four texels around
 * (u, v), and midway between two texels far apart it is away from both, so hard pixels fail.
 * Renderers mix them their own way. In a probe, between an HTML renderer and one that mixes in
 * linear light, 540 pixels differ by more than 24, at density 1, by up to 104 of 255; between
 * HTML and a canvas 2D, 16 at most. Probe of 2026-12-28, its log `probe-1.log`, not in this
 * repository.
 */
export function isMix(
  paint: Paint,
  w: number,
  h: number,
  u: number,
  v: number,
  rgb: Rgb,
  tolerance: number,
): boolean {
  const [px, py] = fileAt(paint, w, h, u, v);
  // From the centres of the texels.
  const [x, y] = [px - 0.5, py - 0.5];
  const [left, top, fw, fh] = paint.frame;
  /** The two texels around `at` on one axis, kept in the frame. */
  const around = (at: number, from: number, size: number): [number, number] => {
    const keep = (each: number): number => Math.min(from + size - 1, Math.max(from, each));
    return [keep(Math.floor(at)), keep(Math.floor(at) + 1)];
  };
  const [x0, x1] = around(x, left, fw);
  const [y0, y1] = around(y, top, fh);
  const four = [
    texel(paint, x0, y0),
    texel(paint, x1, y0),
    texel(paint, x0, y1),
    texel(paint, x1, y1),
  ];
  const [fx, fy] = [x - Math.floor(x), y - Math.floor(y)];
  const midway = (f: number, a: number, b: number): boolean => a !== b && Math.abs(f - 0.5) <= 0.1;
  const onTexel = (f: number, a: number, b: number): boolean => a === b || Math.abs(f - 0.5) >= 0.4;
  const pairs: [Rgb, Rgb][] = [];
  if (midway(fx, x0, x1) && onTexel(fy, y0, y1)) {
    const row = fy < 0.5 ? y0 : y1;
    pairs.push([texel(paint, x0, row), texel(paint, x1, row)]);
  }
  if (midway(fy, y0, y1) && onTexel(fx, x0, x1)) {
    const column = fx < 0.5 ? x0 : x1;
    pairs.push([texel(paint, column, y0), texel(paint, column, y1)]);
  }
  return rgb.every((channel, i) => {
    const near = four.map((colour) => colour[i] ?? 0);
    const away = (from: number): boolean => Math.abs(channel - from) > tolerance;
    return (
      channel >= Math.min(...near) - tolerance &&
      channel <= Math.max(...near) + tolerance &&
      pairs.every(([a, b]) => {
        const [from, to] = [a[i] ?? 0, b[i] ?? 0];
        return Math.abs(from - to) < FAR || (away(from) && away(to));
      })
    );
  });
}
