/**
 * @file Draws backdrops on a 2D context, for a view. It knows no engine, no actor and no renderer.
 */
import { GwenError, type BackdropStyle, type TileGrid } from "@gwenjs/schema";
import { getBackdropTile, type TilePicture } from "./backdrop-tiles.js";
import {
  type BackdropCells,
  type BackdropView,
  getBackdropEdge,
  writeBackdropCells,
  writeBackdropOrigin,
} from "./backdrop.js";
import { RendererErrorCodes } from "./errors.generated.js";

/** What a cell shows, from its top left corner. One pixel of it is one world unit. */
export interface BackdropCell {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/** A backdrop as a grid of cells of one size: the chunks of a map. */
export interface BackdropGrid {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  /** Nothing to draw there: `undefined`. */
  at(column: number, row: number): BackdropCell | undefined;
  /** Gives back what the cells hold. */
  free(): void;
}

/** One backdrop to draw. */
export interface Backdrop {
  /** How many were made before it: for equal orders, the last one is in front. */
  readonly rank: number;
  readonly smooth: boolean;
  readonly style: Omit<BackdropStyle, "front">;
  /** Its owner is on the screen. */
  readonly present: boolean;
  /** Undefined until its picture is there. */
  readonly cells: BackdropGrid | undefined;
  /** The browser refused to draw it. */
  fail(error: unknown): void;
}

export interface BackdropPainter {
  /** Call it once before each picture: it gives back the chunks that are too many. */
  beginPicture(): void;
  /** Sorts them in place, from back to front. Call it when one is added and when an `order` changes. */
  sort(backdrops: Backdrop[]): void;
  /** Draws them, the first one at the back. (0, 0) of the context is the top left corner of the view. */
  draw(context: CanvasRenderingContext2D, view: BackdropView, backdrops: Iterable<Backdrop>): void;
  /** The cells of a map. */
  chunksOf(grid: TileGrid, source: HTMLImageElement, picture: TilePicture): BackdropGrid;
}

/** The tiles of a chunk on each side. Less when they are large: a chunk is not wider than `WIDEST` pixels. */
const TILES = 16;
const WIDEST = 1024;
/** The pixels that the chunks of all the maps keep, when fewer are seen: 64 MB. */
const MOST = 16_777_216;

interface Chunk extends BackdropCell {
  readonly source: HTMLCanvasElement;
  /** The last picture that showed it. */
  seen: number;
  drop(): void;
}

/** A painter of backdrops, with its own chunks. */
export function createBackdropPainter(): BackdropPainter {
  const origin = { x: 0, y: 0 };
  const range: BackdropCells = { firstColumn: 0, firstRow: 0, endColumn: 0, endRow: 0 };
  /** Every chunk, the one seen the longest ago first. */
  const chunks = new Set<Chunk>();
  let pixels = 0;
  let picture = 0;

  const paint = (
    context: CanvasRenderingContext2D,
    view: BackdropView,
    { cells, style }: Backdrop,
  ): void => {
    if (cells === undefined) return;
    const scale = view.zoom * view.density;
    writeBackdropOrigin(view, style, origin);
    writeBackdropCells(view, style, cells.width, cells.height, cells.columns, cells.rows, range);
    for (let row = range.firstRow; row < range.endRow; row += 1) {
      for (let column = range.firstColumn; column < range.endColumn; column += 1) {
        const cell = cells.at(column, row);
        if (cell === undefined) continue;
        const x = column * cells.width;
        const y = row * cells.height;
        // Two cells side by side take the same pixel: no gap and no overlap.
        const left = getBackdropEdge(origin.x, x, 1, scale);
        const top = getBackdropEdge(origin.y, y, 1, scale);
        const right = getBackdropEdge(origin.x, x + cell.width, 1, scale);
        const bottom = getBackdropEdge(origin.y, y + cell.height, 1, scale);
        context.drawImage(cell.source, left, top, right - left, bottom - top);
      }
    }
  };

  const makeChunk = (
    grid: TileGrid,
    source: HTMLImageElement,
    sheet: TilePicture,
    [x, y, width, height]: readonly [x: number, y: number, width: number, height: number],
  ): HTMLCanvasElement | undefined => {
    const { tileSizePx: size = 16 } = grid;
    const across = Math.floor(sheet.width / size);
    let context: CanvasRenderingContext2D | undefined;
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const tile = getBackdropTile(grid, x + column, y + row, sheet) - 1;
        if (tile < 0) continue;
        if (context === undefined) {
          const canvas = source.ownerDocument.createElement("canvas");
          [canvas.width, canvas.height] = [width * size, height * size];
          context = canvas.getContext("2d") ?? undefined;
          if (!context) {
            throw new GwenError(
              RendererErrorCodes.CANVAS_UNAVAILABLE,
              "The browser gives no canvas for the tiles.",
              {
                hint: __GWEN_DEV__
                  ? 'Use fewer or smaller canvases, a smaller ground, or no `repeat: "both"`.'
                  : undefined,
              },
            );
          }
        }
        const from = [(tile % across) * size, Math.floor(tile / across) * size] as const;
        context.drawImage(source, ...from, size, size, column * size, row * size, size, size);
      }
    }
    return context?.canvas;
  };

  return {
    beginPicture() {
      for (const chunk of chunks) {
        // Those of the last picture are at the end: they stay, however many they are.
        if (pixels <= MOST || chunk.seen === picture) break;
        chunk.drop();
      }
      picture += 1;
    },
    sort: (backdrops) =>
      void backdrops.sort(
        (one, other) => (one.style.order ?? 0) - (other.style.order ?? 0) || one.rank - other.rank,
      ),
    draw(context, view, backdrops) {
      for (const backdrop of backdrops) {
        const { opacity = 1, visible = true } = backdrop.style;
        if (!backdrop.present || !visible) continue;
        context.imageSmoothingEnabled = backdrop.smooth;
        // The canvas ignores NaN, and what is not from 0 to 1.
        context.globalAlpha = Number.isNaN(opacity) ? 1 : Math.min(1, Math.max(0, opacity));
        try {
          paint(context, view, backdrop);
        } catch (error) {
          backdrop.fail(error);
        }
      }
    },
    chunksOf(grid, source, sheet) {
      const { mapWidthTiles, mapHeightTiles, tileSizePx: size = 16 } = grid;
      const side = Math.max(1, Math.min(TILES, Math.floor(WIDEST / size)));
      const columns = Math.ceil(mapWidthTiles / side);
      /** `undefined`: no tile there. */
      const made = new Map<number, Chunk | undefined>();
      const make = (column: number, row: number, key: number): Chunk | undefined => {
        const [x, y] = [column * side, row * side];
        const [w, h] = [Math.min(side, mapWidthTiles - x), Math.min(side, mapHeightTiles - y)];
        const canvas = makeChunk(grid, source, sheet, [x, y, w, h]);
        if (canvas === undefined) return undefined;
        const [width, height] = [w * size, h * size];
        pixels += width * height;
        const chunk = {
          source: canvas,
          width,
          height,
          seen: 0,
          drop() {
            made.delete(key);
            chunks.delete(chunk);
            pixels -= width * height;
            // At once: the browser can keep a canvas that nobody holds for a long time.
            canvas.width = 0;
          },
        };
        return chunk;
      };
      return {
        width: side * size,
        height: side * size,
        columns,
        rows: Math.ceil(mapHeightTiles / side),
        at(column, row) {
          const key = row * columns + column;
          if (!made.has(key)) made.set(key, make(column, row, key));
          const chunk = made.get(key);
          if (chunk === undefined || chunk.seen === picture) return chunk;
          chunk.seen = picture;
          chunks.delete(chunk);
          chunks.add(chunk);
          return chunk;
        },
        free: () => made.forEach((chunk) => chunk?.drop()),
      };
    },
  };
}
