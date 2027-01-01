/**
 * The map of tiles and the scenery a game asks a renderer to draw: `#gwen/backdrop`. Types only:
 * no byte at run time.
 *
 * @module
 */
import type { AssetRef } from "./assets.js";

/** What every backdrop has. All of it can change with `set`, but `front`. */
export interface BackdropStyle {
  /** The place of the top left corner, in world units. The default is (0, 0). */
  readonly at?: readonly [x: number, y: number];
  /**
   * How much of the move of the camera it follows, on each axis. The default is [1, 1]: it stands in
   * the world. At 0.5 it moves half as fast on the screen, at 0 it does not move. The rule, at any
   * zoom: it is drawn as by a camera at `camera * parallax`. So it is at its place `at` when the
   * camera is at (0, 0), and the zoom makes it bigger, also at 0.
   */
  readonly parallax?: readonly [x: number, y: number];
  /**
   * `front` is false by default: behind every look of `#gwen/visual`. True: in front of them all.
   * Fixed for the life of the backdrop.
   */
  readonly front?: boolean;
  /**
   * `order` is any finite number, 0 by default, among the backdrops of the same side. A higher one
   * is in front. For equal orders, the one created last is in front. It is not compared with the
   * `order` of a look.
   */
  readonly order?: number;
  /** `opacity` goes from 0 to 1. The default is 1. */
  readonly opacity?: number;
  /** `visible` is true by default. */
  readonly visible?: boolean;
}

/**
 * The tiles of a map. `BuildTilemapPhysicsChunksInput` of `@gwenjs/physics2d` is one: give the same
 * object to both, and the same place to `at` and to the `origin` of the collisions.
 */
export interface TileGrid {
  /** Row after row, the top one first. 0 is no tile. `n` is the tile `n - 1` of the picture. */
  readonly tiles: ArrayLike<number>;
  readonly mapWidthTiles: number;
  readonly mapHeightTiles: number;
  /** The side of a tile, in world units and in pixels of the picture. The default is 16. */
  readonly tileSizePx?: number;
}

/** A map of tiles. */
export interface TilesLook extends BackdropStyle {
  /** Read at the call: a later change of `grid.tiles` is not seen. */
  readonly grid: TileGrid;
  /** The tiles side by side, with no space: row after row, the top one first. */
  readonly image: AssetRef<"image">;
  /** Keeps hard pixels. False by default, as for `useImage`. Fixed for the life of the map. */
  readonly pixelated?: boolean;
}

/** A picture of the scenery: a sky, a line of hills. One unit for one pixel of the file. */
export interface SceneryLook extends BackdropStyle {
  readonly image: AssetRef<"image">;
  /** Repeats the picture without end on this axis, on both sides. No `repeat`: one picture. */
  readonly repeat?: "x" | "y" | "both";
  /** Keeps hard pixels. False by default. Fixed for the life of the picture. */
  readonly pixelated?: boolean;
}

/**
 * A backdrop of a renderer. `set` changes the fields it is given. Nothing is drawn until its picture
 * is loaded. A `set` made before that is kept: the last value given wins at the first drawing.
 */
export interface BackdropHandle {
  set(change: Partial<Omit<BackdropStyle, "front">>): void;
}

/** The handle of a map of tiles: its own type, so that a map can get more with no break. */
export interface TilesHandle extends BackdropHandle {}

/**
 * What `#gwen/backdrop` exports. Both are called in a scene, a system or an actor.
 *
 * - A backdrop stands in the world: it does not follow the actor that made it.
 * - It leaves with its owner, and is hidden while its owner sleeps or waits in a pool.
 * - Without a camera, (0, 0) is the centre of the screen at zoom 1.
 * - Two tiles side by side have no gap and no overlap, at any place and any zoom of the camera.
 * - Nothing of the other tiles of the picture shows at the side of a tile.
 * - `preloadImage` of `#gwen/visual` loads a picture before: it fills the same store.
 */
export interface BackdropEntry {
  readonly useTiles: (look: TilesLook) => TilesHandle;
  readonly useScenery: (look: SceneryLook) => BackdropHandle;
}
