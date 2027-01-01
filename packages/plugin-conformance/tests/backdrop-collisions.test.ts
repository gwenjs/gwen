import { expect, it } from "vitest";
import { buildTilemapPhysicsChunks } from "@gwenjs/physics2d/tilemap";
import { onBackdropPage, shown } from "./backdrop-harness.js";

it("boxes cover drawn tiles", () =>
  onBackdropPage(async (game) => {
    expect(await shown(game, "map-1")).toBe(true);
    const grid = game.live()[0]?.grid;
    expect(grid).toBeDefined();
    if (!grid) return;
    const tiles = Array.from(grid.tiles);
    const width = grid.mapWidthTiles;
    // A grid that tells a wrong box: holes, no symmetry, more than one chunk wide.
    expect(width).toBeGreaterThan(16);
    expect(tiles).toContain(0);
    const filled = tiles.map((tile) => (tile === 0 ? 0 : 1));
    const mirrored = filled.map((_, at) => filled[at - 2 * (at % width) + width - 1]);
    expect(mirrored).not.toEqual(filled);
    expect([...filled].reverse()).not.toEqual(filled);
    // Nor with its rows in reverse order: a map turned over would not show.
    const turned = filled.map(
      (_, at) => filled[filled.length - width * (1 + Math.floor(at / width)) + (at % width)],
    );
    expect(turned).not.toEqual(filled);

    // The number of boxes on each cell of the map.
    const boxed = tiles.map(() => 0);
    const { chunks, chunkSizeTiles } = buildTilemapPhysicsChunks({ ...grid, tiles });
    for (const { chunkX, chunkY, rects } of chunks) {
      for (const { x, y, w, h } of rects) {
        for (let row = y; row < y + h; row++) {
          for (let column = x; column < x + w; column++) {
            const at = (chunkY * chunkSizeTiles + row) * width + chunkX * chunkSizeTiles + column;
            boxed[at] = (boxed[at] ?? 0) + 1;
          }
        }
      }
    }
    expect(boxed).toEqual(filled);
  }));
