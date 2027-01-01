/** The object given to the collisions is the one given to the drawing: one grid, no cast. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "./support/ts-program.js";

const packageDir = packageDirOf(import.meta.url, "..");

describe("backdrop grid", () => {
  it("the collision input is a tile grid", () => {
    const { reported, expected } = compileSnippets(packageDir, "backdrop-", {
      grid: [
        [
          'import { buildTilemapPhysicsChunks, type BuildTilemapPhysicsChunksInput } from "../../src/tilemap";',
        ],
        ['import type { AssetRef, BackdropEntry, TileGrid } from "@gwenjs/schema";'],
        ["declare const backdrop: BackdropEntry;"],
        ['declare const image: AssetRef<"image">;'],
        ["declare const input: BuildTilemapPhysicsChunksInput;"],
        ["export const grid: TileGrid = input;"],
        ["export const chunks = buildTilemapPhysicsChunks(input);"],
        ["backdrop.useTiles({ grid: input, image });"],
        // The control: `TileGrid` asks for something.
        ["export const short: TileGrid = { tiles: input.tiles, mapHeightTiles: 1 };", 2741],
      ],
    });

    expect(reported).toEqual(expected);
  }, 120_000);
});
