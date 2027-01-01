/** @file The rules of a backdrop that every renderer follows: place, lines and seen cells. */
import type { BackdropStyle } from "@gwenjs/schema";

/** A camera and its view, as the rules of a backdrop read them. */
export interface BackdropView {
  /** The place of the camera, in world units. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
  /** Device pixels for one CSS pixel. */
  readonly density: number;
  /** The size of the view, in device pixels. */
  readonly width: number;
  readonly height: number;
  /** The turn of the camera, in radians. */
  readonly angle: number;
}

/** A range of cells of a grid. The end is not in it. All 0: no cell. */
export interface BackdropCells {
  firstColumn: number;
  firstRow: number;
  endColumn: number;
  endRow: number;
}

/**
 * Writes in `out` where a backdrop starts in a view: the pixel of the device of its corner `at`,
 * from the top left of the view, not turned and not rounded. A backdrop is drawn as by a camera at
 * `camera * parallax`. It allocates nothing.
 */
export function writeBackdropOrigin(
  view: BackdropView,
  style: Pick<BackdropStyle, "at" | "parallax">,
  out: { x: number; y: number },
): void {
  const scale = view.zoom * view.density;
  out.x = view.width / 2 + ((style.at?.[0] ?? 0) - view.x * (style.parallax?.[0] ?? 1)) * scale;
  out.y = view.height / 2 + ((style.at?.[1] ?? 0) - view.y * (style.parallax?.[1] ?? 1)) * scale;
}

/**
 * The pixel of the device of the line `i` of a grid, whose cells are `size` world units long and
 * `scale` is `zoom * density`. The two pieces at a line take this number: no gap and no overlap.
 */
export function getBackdropEdge(origin: number, i: number, size: number, scale: number): number {
  return Math.round(origin + i * size * scale);
}

/**
 * Writes in `out` the cells of a grid that the view can see: those that touch it, or the box around
 * it when the camera turns, and half a pixel of the device more. `columns` or `rows` at `Infinity`
 * is a grid with no first and no last cell on this axis. It allocates nothing.
 */
export function writeBackdropCells(
  view: BackdropView,
  style: Pick<BackdropStyle, "at" | "parallax">,
  cellW: number,
  cellH: number,
  columns: number,
  rows: number,
  out: BackdropCells,
): void {
  const scale = view.zoom * view.density;
  const cos = Math.abs(Math.cos(view.angle));
  const sin = Math.abs(Math.sin(view.angle));
  // From the corner of the grid to the centre of the view, and half of the view, in device pixels.
  const x = (view.x * (style.parallax?.[0] ?? 1) - (style.at?.[0] ?? 0)) * scale;
  const y = (view.y * (style.parallax?.[1] ?? 1) - (style.at?.[1] ?? 0)) * scale;
  const halfW = (view.width * cos + view.height * sin) / 2 + 0.5;
  const halfH = (view.width * sin + view.height * cos) / 2 + 0.5;
  let firstColumn = Math.floor((x - halfW) / (cellW * scale));
  let firstRow = Math.floor((y - halfH) / (cellH * scale));
  let endColumn = Math.ceil((x + halfW) / (cellW * scale));
  let endRow = Math.ceil((y + halfH) / (cellH * scale));
  if (columns !== Number.POSITIVE_INFINITY) {
    firstColumn = Math.max(0, firstColumn);
    endColumn = Math.min(columns, endColumn);
  }
  if (rows !== Number.POSITIVE_INFINITY) {
    firstRow = Math.max(0, firstRow);
    endRow = Math.min(rows, endRow);
  }
  const seen =
    view.width > 0 &&
    view.height > 0 &&
    scale > 0 &&
    cellW > 0 &&
    cellH > 0 &&
    endColumn > firstColumn &&
    endRow > firstRow;
  out.firstColumn = seen ? firstColumn : 0;
  out.firstRow = seen ? firstRow : 0;
  out.endColumn = seen ? endColumn : 0;
  out.endRow = seen ? endRow : 0;
}
