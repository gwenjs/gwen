/** The wrong maps of a backdrop: what development says, and what production draws. */
import { GwenError, type AssetRef, type TileGrid } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as renderer from "../src/index.js";
import type { TilePicture } from "../src/index.js";

const grid = (change: Partial<TileGrid> = {}): TileGrid => ({
  tiles: [1, 2, 4, 3, 5, 6],
  mapWidthTiles: 3,
  mapHeightTiles: 2,
  ...change,
});

const ref: AssetRef<"image"> = { kind: "image", key: "sheet", url: "sheet.png" };

/** The hints of a tile above the picture: one for a flip of Tiled, one for any other number. */
const TILED =
  "Tiled writes a turned or mirrored tile with its four highest bits set: export with no " +
  "flip, or use `tile & 0x0fffffff`, which draws the tile upright.";
const otherHint = (size: number): string =>
  `Give the picture of this map, or the tileSizePx of its tiles: tileSizePx is ${size} here.`;

/** 3 by 2 tiles of 16: six tiles. */
const picture = (change: Partial<TilePicture> = {}): TilePicture => ({
  ref,
  width: 48,
  height: 32,
  ...change,
});

/** The fault of a map in development, and that there is none in production. */
function faults(
  of: TileGrid,
  words: readonly string[],
  hint: readonly string[],
  drawn?: TilePicture,
): void {
  if (!__GWEN_DEV__) {
    // The check is there, and says nothing.
    expect(renderer.getTileGridFault).toBeTypeOf("function");
    expect(renderer.getTileGridFault(of, drawn)).toBeUndefined();
    return;
  }
  const fault = renderer.getTileGridFault?.(of, drawn);
  expect(fault).toBeInstanceOf(GwenError);
  expect(fault?.code).toBe("RENDERER:TILES_INVALID");
  for (const word of words) expect(fault?.message).toContain(word);
  for (const word of hint) expect(fault?.hint).toContain(word);
}

describe("backdrop tile rules", () => {
  it("faults of a grid alone", () => {
    for (const value of [0, -1, 1.5, Number.NaN]) {
      for (const side of ["mapWidthTiles", "mapHeightTiles", "tileSizePx"] as const) {
        faults(grid({ [side]: value }), [`${side} is ${value}`], ["whole number above 0"]);
      }
    }
    for (const tiles of [
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5, 6, 1],
    ]) {
      faults(grid({ tiles }), [`tiles.length is ${tiles.length}`, "3 x 2"], ["0 is no tile"]);
    }
    for (const value of [-1, 1.5, Number.NaN]) {
      faults(grid({ tiles: [1, 2, 3, 4, value, 6] }), [`column 1, row 1: ${value}`], ["whole"]);
    }
    // Only the first fault, in the order of the table.
    faults(grid({ mapWidthTiles: 0, tiles: [-1] }), ["mapWidthTiles is 0"], []);
    faults(grid({ tiles: [-1] }), ["tiles.length is 1"], []);
    faults(grid({ tiles: [1, -2, -3, 1, 1, 1] }), ["column 1, row 0: -2"], []);
    // A good map: 16 by default, and any whole size above 0.
    for (const good of [grid(), grid({ tiles: [0, 0, 0, 0, 0, 99] }), grid({ tileSizePx: 1 })]) {
      expect(renderer.getTileGridFault(good)).toBeUndefined();
    }
  });

  it("faults against the picture", () => {
    // The last tile of the picture passes, the next one is refused.
    const beyond = grid({ tiles: [1, 2, 3, 4, 7, 6] });
    const words = ["column 1, row 1", "tile 7", '"sheet.png"', "6 tiles"];
    faults(beyond, words, [otherHint(16)], picture());
    expect(renderer.getTileGridFault(grid(), picture())).toBeUndefined();
    // Each side counts its whole tiles.
    faults(grid(), ["tile 5", "4 tiles"], [otherHint(16)], picture({ width: 32 }));

    for (const size of [{ width: 50 }, { height: 47 }]) {
      const words = ['"sheet.png"', "multiple of tileSizePx (16)"];
      faults(grid(), words, ["tileSizePx"], picture(size));
    }
    // The order of the table: a wrong grid, then a tile above, then the sides of the picture.
    faults(grid({ tiles: [1] }), ["tiles.length"], [], picture({ width: 50 }));
    faults(grid({ tiles: [7, 1, 1, 1, 1, -1] }), ["column 2, row 1: -1"], [], picture());
    faults(beyond, ["tile 7"], [], picture({ width: 50 }));

    const url = `data:image/png;base64,${"A".repeat(500)}`;
    const name = renderer.getPictureName({ ...ref, url });
    faults(beyond, [`"${name}"`], [], picture({ ref: { ...ref, url } }));
    if (__GWEN_DEV__) {
      const fault = renderer.getTileGridFault(beyond, picture({ ref: { ...ref, url } }));
      expect(fault?.message).not.toContain("AAAA");
    }
  });

  it("the hint of a tile above the picture fits its number", () => {
    const holding = (tile: number, tileSizePx = 16): TileGrid =>
      grid({ tiles: [1, 2, 3, 4, tile, 6], tileSizePx });
    // Both sides of the first number that has one of the four highest bits.
    faults(holding(0x0fffffff), [`tile ${0x0fffffff}`], [otherHint(16)], picture());
    faults(holding(0x10000000), [`tile ${0x10000000}`], [TILED], picture());
    // The value in use is named, also when it is given.
    faults(holding(7, 24), ["above the 2 tiles"], [otherHint(24)], picture());
    // A picture smaller than one tile holds none.
    faults(grid(), ["tile 1", "above the 0 tiles"], [otherHint(16)], picture({ width: 15 }));
  });

  it("gives the drawn tile", () => {
    const tileOf = (
      of: TileGrid,
      column: number,
      row: number,
      drawn: TilePicture = picture(),
    ): number | undefined => renderer.getBackdropTile?.(of, column, row, drawn);

    expect([tileOf(grid(), 0, 0), tileOf(grid(), 2, 0), tileOf(grid(), 0, 1)]).toEqual([1, 4, 3]);
    // Out of the map.
    const out = [
      [-1, 1],
      [3, 0],
      [0, -1],
      [0, 2],
    ] as const;
    const long = grid({ tiles: [1, 2, 4, 3, 5, 6, 1, 1, 1] });
    expect(out.map(([column, row]) => tileOf(long, column, row))).toEqual([0, 0, 0, 0]);
    // A tile that is missing, negative, not whole or above the picture.
    const bad = grid({ tiles: [-1, 1.5, Number.NaN, 7, 6] });
    expect([0, 1, 2].map((column) => tileOf(bad, column, 0))).toEqual([0, 0, 0]);
    expect([0, 1, 2].map((column) => tileOf(bad, column, 1))).toEqual([0, 6, 0]);
    // A side of the map or the size of a tile that is wrong: nothing is drawn.
    for (const change of [
      { mapWidthTiles: 0 },
      { mapWidthTiles: 1.5 },
      { mapHeightTiles: 0 },
      { mapHeightTiles: 1.5 },
      { tileSizePx: 0 },
      { tileSizePx: -16 },
      { tileSizePx: 2.5 },
    ]) {
      expect(tileOf(grid(change), 0, 0), JSON.stringify(change)).toBe(0);
    }
    // The part of a tile at the right and at the bottom of the picture is ignored.
    const seven = grid({ tiles: [6, 7, 0, 0, 0, 0] });
    const cut = picture({ width: 63, height: 47 });
    expect([tileOf(seven, 0, 0, cut), tileOf(seven, 1, 0, cut)]).toEqual([6, 0]);
    // A smaller tile makes more of them.
    expect(tileOf(seven, 1, 0, picture({ width: 64, height: 32 }))).toBe(7);
  });
});
