/** @file The wrong maps of a backdrop: the check of development, and the tile production draws. */
import { GwenError, type AssetRef, type TileGrid } from "@gwenjs/schema";
import { RendererErrorCodes } from "./errors.generated.js";
import { getPictureName } from "./picture-name.js";

/** The picture of the tiles of a map, once loaded. */
export interface TilePicture {
  readonly ref: AssetRef<"image">;
  /** The size of the file, in its pixels. */
  readonly width: number;
  readonly height: number;
}

/** A side of a map or of a tile: a whole number above 0. */
function isSide(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function tilesIn(picture: TilePicture, size: number): number {
  return Math.floor(picture.width / size) * Math.floor(picture.height / size);
}

function refuse(what: string, hint: string): GwenError {
  return new GwenError(RendererErrorCodes.TILES_INVALID, what, { hint });
}

/**
 * The first fault of a map, in the order of the table of `#gwen/backdrop`, as a
 * `RENDERER:TILES_INVALID` to throw or to tell. `undefined` when there is none. With no `picture`,
 * the grid alone. With it, the grid and then its picture.
 *
 * Only the first fault is returned: a renderer tells it on `engine.errors` once for a map, never for
 * each tile nor each frame.
 *
 * In production it returns `undefined` and adds no byte to a game.
 */
export function getTileGridFault(grid: TileGrid, picture?: TilePicture): GwenError | undefined {
  if (__GWEN_DEV__) {
    const { tiles, mapWidthTiles: columns, mapHeightTiles: rows, tileSizePx: size = 16 } = grid;
    const sides = { mapWidthTiles: columns, mapHeightTiles: rows, tileSizePx: size };
    for (const [name, value] of Object.entries(sides)) {
      if (!isSide(value)) return refuse(`${name} is ${value}.`, "Give a whole number above 0.");
    }
    if (tiles.length !== columns * rows) {
      return refuse(
        `tiles.length is ${tiles.length}, but a map of ${columns} x ${rows} has ${columns * rows} tiles.`,
        "Give one number for each tile, row after row, the top one first. 0 is no tile.",
      );
    }
    const placeOf = (at: number): string =>
      `column ${at % columns}, row ${Math.floor(at / columns)}`;
    const count = picture === undefined ? Number.POSITIVE_INFINITY : tilesIn(picture, size);
    let above = -1;
    for (let at = 0; at < tiles.length; at++) {
      const tile = tiles[at] ?? Number.NaN;
      if (!Number.isInteger(tile) || tile < 0) {
        return refuse(
          `${placeOf(at)}: ${tile} is not a tile number.`,
          "A tile number is a whole number, 0 or more. 0 is no tile.",
        );
      }
      if (above < 0 && tile > count) above = at;
    }
    if (picture === undefined) return undefined;
    const name = getPictureName(picture.ref);
    if (above >= 0) {
      return refuse(
        `${placeOf(above)}: the tile ${tiles[above]} is above the ${count} tiles of "${name}".`,
        // Tiled sets the four highest bits of a turned or mirrored tile. Below, no flip did it.
        Number(tiles[above]) > 0x0fffffff
          ? "Tiled writes a turned or mirrored tile with its four highest bits set: export with no " +
              "flip, or use `tile & 0x0fffffff`, which draws the tile upright."
          : `Give the picture of this map, or the tileSizePx of its tiles: tileSizePx is ${size} here.`,
      );
    }
    if (picture.width % size !== 0 || picture.height % size !== 0) {
      return refuse(
        `"${name}" is ${picture.width} x ${picture.height} pixels: a side is not a multiple of tileSizePx (${size}).`,
        "Give a picture whose sides are multiples of tileSizePx: the rest is not drawn.",
      );
    }
  }
  return undefined;
}

/**
 * The tile to draw at a cell, or 0 for none. It is what every renderer draws of a wrong map in
 * production: nothing for a wrong side of the map or of a tile; no tile where `tiles` is short, or
 * for a number that is negative, not whole or above the picture. It allocates nothing.
 */
export function getBackdropTile(
  grid: TileGrid,
  column: number,
  row: number,
  picture: TilePicture,
): number {
  const columns = grid.mapWidthTiles;
  const rows = grid.mapHeightTiles;
  const size = grid.tileSizePx ?? 16;
  if (!isSide(columns) || !isSide(rows) || !isSide(size)) return 0;
  if (column < 0 || column >= columns || row < 0 || row >= rows) return 0;
  const tile = grid.tiles[row * columns + column] ?? 0;
  return Number.isInteger(tile) && tile > 0 && tile <= tilesIn(picture, size) ? tile : 0;
}
