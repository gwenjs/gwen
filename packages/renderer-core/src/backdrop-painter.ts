/**
 * @file Draws backdrops on a 2D context, for a view. It knows no engine, no actor and no renderer.
 */
import { GwenError, type BackdropStyle, type SceneryLook, type TileGrid } from "@gwenjs/schema";
import { getBackdropTile, type TilePicture } from "./backdrop-tiles.js";
import {
  type BackdropCells,
  type BackdropView,
  getBackdropEdge,
  writeBackdropCells,
  writeBackdropOrigin,
} from "./backdrop.js";
import { askWitness, type CanvasWatch, createCanvasWatch, keepWitness } from "./canvas-watch.js";
import { RendererErrorCodes } from "./errors.generated.js";

/** What a cell shows, from its top left corner. One pixel of it is one world unit. */
export interface BackdropCell {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/** A backdrop as a grid of cells of one size: the chunks of a map, or the copies of a picture. */
export interface BackdropGrid {
  readonly width: number;
  readonly height: number;
  /** `Infinity`: no first and no last one. */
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
  /**
   * The cells of a picture of the scenery.
   * @throws {GwenError} `RENDERER:CANVAS_UNAVAILABLE` when the browser gives no canvas for the copies.
   */
  copiesOf(source: HTMLImageElement, repeat?: SceneryLook["repeat"]): BackdropGrid;
  /** Gives everything back: the chunks, and the canvas of a camera that turns. */
  end(): void;
}

/** The browser gives no canvas. */
const noCanvas = (message: string): GwenError =>
  new GwenError(RendererErrorCodes.CANVAS_UNAVAILABLE, message, {
    hint: __GWEN_DEV__
      ? 'Use fewer or smaller canvases, a smaller ground, or no `repeat: "both"`.'
      : undefined,
  });

/** It has something to draw, for now. */
const isShown = ({ present, cells, style }: Backdrop): boolean =>
  present && cells !== undefined && style.visible !== false;

/** The tiles of a chunk on each side. Less when they are large: a chunk is not wider than `WIDEST` pixels. */
const TILES = 16;
const WIDEST = 1024;
/** The pixels that the chunks of all the maps keep, when fewer are seen: 64 MB. */
const MOST = 16_777_216;
/** A picture that repeats is held as many times as it takes to be this wide: fewer draws in a frame. */
const COPIED = 256;
/**
 * The same on both axes, where the draws multiply: 1024 pixels on a side at most, 4 MB. A picture of 256 by 256,
 * seen from far (zoom 0.1, 1920 by 1080), took 6.28 ms of work in a frame when held on 256 pixels, and 1.87 to
 * 2.12 ms on 1024 (Chromium, Apple M4 Max).
 */
const COPIED_ON_BOTH = 1024;
/** The side of the canvas of a camera that turns. Safari on iOS refused more than 4096 x 4096 pixels. */
const STRAIGHT = 4096;

interface Chunk extends BackdropCell {
  readonly source: HTMLCanvasElement;
  /** The last picture that showed it. */
  seen: number;
  drop(): void;
}

/**
 * A painter of backdrops, with its own chunks. A turned view makes two small objects for each picture
 * of the screen.
 *
 * When the browser empties its canvases, it forgets them all, then calls `onEmptied`: draw again there.
 * It does the same once when the browser gives, late, a witness that it had refused.
 */
export function createBackdropPainter(onEmptied?: () => void): BackdropPainter {
  const origin = { x: 0, y: 0 };
  const range: BackdropCells = { firstColumn: 0, firstRow: 0, endColumn: 0, endRow: 0 };
  /** Every chunk, the one seen the longest ago first. */
  const chunks = new Set<Chunk>();
  let pixels = 0;
  let picture = 0;
  /** What a camera that turns sees, drawn straight. */
  let straight: CanvasRenderingContext2D | undefined;
  /** The last picture that used it. */
  let turned = 0;

  const release = (): void => {
    if (straight) straight.canvas.width = 0;
    straight = undefined;
  };

  /** For each picture of the scenery that holds a canvas and is not freed: forgets this canvas. */
  const copied = new Set<() => void>();
  let watch: CanvasWatch | undefined;
  /** The picture of the last signal. One drawn picture later, it says what is kept again. */
  let emptiedAt = Number.NaN;

  /** The browser emptied them all. A lost canvas is not drawn on again: WebKit paints it wrong. */
  const emptied = (): void => {
    emptiedAt = picture;
    for (const chunk of chunks) chunk.drop();
    release();
    for (const forget of copied) forget();
    onEmptied?.();
  };
  /** A canvas is kept from now on: it is watched. */
  const keep = (): void => {
    if (watch) keepWitness();
    else watch = createCanvasWatch(emptied);
  };
  /** Not at a signal: the renderer draws again in it, or later, with the same witness. */
  const unkeep = (): void => {
    if (chunks.size > 0 || straight || copied.size > 0) return;
    watch?.stop();
    watch = undefined;
  };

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

  const paintAll = (
    context: CanvasRenderingContext2D,
    view: BackdropView,
    backdrops: Iterable<Backdrop>,
  ): void => {
    for (const backdrop of backdrops) {
      if (!isShown(backdrop)) continue;
      const { opacity = 1 } = backdrop.style;
      context.imageSmoothingEnabled = backdrop.smooth;
      // The canvas ignores NaN, and what is not from 0 to 1.
      context.globalAlpha = Number.isNaN(opacity) ? 1 : Math.min(1, Math.max(0, opacity));
      try {
        paint(context, view, backdrop);
      } catch (error) {
        backdrop.fail(error);
      }
    }
  };

  /**
   * Draws them straight on a canvas of their own, then turns it in one piece: a whole pixel means nothing once
   * turned. They have all the same `smooth`.
   */
  const turn = (
    context: CanvasRenderingContext2D,
    view: BackdropView,
    backdrops: readonly Backdrop[],
  ): void => {
    const { width, height, angle } = view;
    // The longest side at any angle: the canvas keeps its size while the camera turns.
    const longest = Math.ceil(Math.hypot(width, height)) + 2;
    const shrink = Math.min(1, STRAIGHT / longest);
    const side = Math.min(STRAIGHT, longest);
    if (straight === undefined) {
      const canvas = context.canvas.ownerDocument.createElement("canvas");
      straight = canvas.getContext("2d") ?? undefined;
      if (straight) keep();
    }
    if (straight === undefined) {
      const error = noCanvas("The browser gives no canvas for a camera that turns.");
      for (const backdrop of backdrops) backdrop.fail(error);
      return;
    }
    const { canvas } = straight;
    if (canvas.width < side) canvas.width = canvas.height = side;
    turned = picture;
    const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
    const w = Math.min(side, Math.ceil((width * cos + height * sin) * shrink) + 2);
    const h = Math.min(side, Math.ceil((width * sin + height * cos) * shrink) + 2);
    straight.clearRect(0, 0, w, h);
    const density = view.density * shrink;
    paintAll(straight, { ...view, density, width: w, height: h, angle: 0 }, backdrops);
    context.save();
    context.globalAlpha = 1;
    context.imageSmoothingEnabled = backdrops[0]?.smooth ?? true;
    context.translate(width / 2, height / 2);
    context.rotate(-angle);
    context.scale(1 / shrink, 1 / shrink);
    context.drawImage(canvas, 0, 0, w, h, -w / 2, -h / 2, w, h);
    context.restore();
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
          if (!context) throw noCanvas("The browser gives no canvas for the tiles.");
        }
        const from = [(tile % across) * size, Math.floor(tile / across) * size] as const;
        context.drawImage(source, ...from, size, size, column * size, row * size, size, size);
      }
    }
    return context?.canvas;
  };

  return {
    beginPicture() {
      let given = false;
      for (const chunk of chunks) {
        // Those of the last picture are at the end: they stay, however many they are.
        if (pixels <= MOST || chunk.seen === picture) break;
        chunk.drop();
        given = true;
      }
      // The camera turns no more: it is as large as the screen, or more.
      if (straight && turned !== picture) {
        release();
        given = true;
      }
      if (given || picture === emptiedAt + 1) unkeep();
      // Canvases are kept: a refused witness is asked again.
      if (watch) askWitness();
      picture += 1;
    },
    sort: (backdrops) =>
      void backdrops.sort(
        (one, other) => (one.style.order ?? 0) - (other.style.order ?? 0) || one.rank - other.rank,
      ),
    draw(context, view, backdrops) {
      if (view.angle === 0) {
        paintAll(context, view, backdrops);
        return;
      }
      let group: Backdrop[] = [];
      for (const backdrop of backdrops) {
        if (!isShown(backdrop)) continue;
        if (group[0] && group[0].smooth !== backdrop.smooth) {
          turn(context, view, group);
          group = [];
        }
        group.push(backdrop);
      }
      if (group.length > 0) turn(context, view, group);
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
        chunks.add(chunk);
        keep();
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
        free() {
          made.forEach((chunk) => chunk?.drop());
          unkeep();
        },
      };
    },
    copiesOf(source, repeat) {
      const { naturalWidth, naturalHeight } = source;
      const endless = {
        x: repeat === "x" || repeat === "both",
        y: repeat === "y" || repeat === "both",
      };
      const times = (side: number): number =>
        repeat === "both"
          ? Math.max(1, Math.floor(COPIED_ON_BOTH / side))
          : Math.ceil(COPIED / side);
      const width = naturalWidth * (endless.x ? times(naturalWidth) : 1);
      const height = naturalHeight * (endless.y ? times(naturalHeight) : 1);
      let held: HTMLCanvasElement | undefined;
      const make = (): BackdropCell => {
        const copies = source.ownerDocument.createElement("canvas");
        [copies.width, copies.height] = [width, height];
        const context = copies.getContext("2d");
        if (!context) throw noCanvas("The browser gives no canvas for the scenery.");
        context.drawImage(source, 0, 0, naturalWidth, naturalHeight);
        // What is there is drawn beside itself, then under itself: twice as much each time.
        for (let done = naturalWidth; done < width; done *= 2) context.drawImage(copies, done, 0);
        for (let done = naturalHeight; done < height; done *= 2) context.drawImage(copies, 0, done);
        keep();
        held = copies;
        return { source: copies, width, height };
      };
      /** A canvas is needed: the picture alone is too small. */
      const small = width > naturalWidth || height > naturalHeight;
      let cell: BackdropCell | undefined = small ? make() : { source, width, height };
      let freed = false;
      const forget = (): void => {
        if (held) held.width = 0;
        cell = undefined;
      };
      if (small) copied.add(forget);
      return {
        width,
        height,
        columns: endless.x ? Number.POSITIVE_INFINITY : 1,
        rows: endless.y ? Number.POSITIVE_INFINITY : 1,
        // Emptied by the browser: made again when it is next seen.
        at: () => (freed ? cell : (cell ??= make())),
        free() {
          if (!copied.delete(forget)) return;
          freed = true;
          forget();
          unkeep();
        },
      };
    },
    end() {
      for (const chunk of chunks) chunk.drop();
      release();
      unkeep();
    },
  };
}
